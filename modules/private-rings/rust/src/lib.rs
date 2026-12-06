//! Private rings for practice money: the app's layer over the shielded-pool mobile wallet
//! (`spr-mobile`). The app sends one JSON command and gets one JSON answer back.
//!
//! - Spends are proved on this device; no server sees an amount.
//! - The practice key signs here. Its seed comes from the app's secure storage and is never
//!   written anywhere by this layer, except by the command-line tool's own test files.
//! - Every request goes to Lunko Edge, which holds the provider key.
//! - Each transaction is checked against what was asked before it is signed.

mod http;
#[cfg(target_os = "android")]
mod jni;

use std::{
    collections::HashMap,
    panic::AssertUnwindSafe,
    sync::{Arc, Mutex, OnceLock, PoisonError},
    time::{Duration, Instant},
};

use ed25519_dalek::{Signer, SigningKey};
use serde::Deserialize;
use serde_json::{json, Value};
use spr_mobile::{
    derivation_message, MobileWallet, Operation, Output, PreparedTransaction, RegistrationStatus,
    WalletConfig, WalletError,
};
use zeroize::Zeroizing;

/// The most notes one spend proves. Keeps proving keys small (7 and 12 MB) and proofs fast;
/// a wallet that needs more notes for a payment merges them first.
const MAX_SPEND_INPUTS: u32 = 2;

struct Account {
    key: SigningKey,
    owner: String,
    edge: String,
    wallet: MobileWallet,
}

type Accounts = Mutex<HashMap<String, Arc<Mutex<Account>>>>;

fn accounts() -> &'static Accounts {
    static ACCOUNTS: OnceLock<Accounts> = OnceLock::new();
    ACCOUNTS.get_or_init(Default::default)
}

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
enum Command {
    /// A new practice key. Returns its seed for the app's secure storage, or writes it to
    /// `seed_file` (the command-line tool's tests).
    NewKey { seed_file: Option<String> },
    /// Opens the shielded wallet of a practice key.
    Open {
        account: String,
        seed: Option<String>,
        seed_file: Option<String>,
        edge: String,
        key_dir: String,
    },
    Status { account: String },
    /// Devnet SOL from the faucet, for fees and the first deposit.
    Airdrop { account: String, lamports: u64 },
    /// Publishes the wallet's shielded address, so that others can pay it privately.
    Register { account: String },
    /// Moves public SOL into the private balance. Public: who, how much.
    Deposit { account: String, lamports: u64 },
    /// Pays a registered account privately. Public: sender, recipient. Hidden: the amount.
    Send { account: String, to: String, lamports: u64 },
    /// An ordinary Solana transfer of public SOL ("Public" mode): everything is visible.
    TransferPublic { account: String, to: String, lamports: u64 },
    Balances { account: String },
    Activity { account: String },
    /// Downloads the proving keys spends need, ahead of the first send.
    Prefetch { account: String },
    Close { account: String },
}

struct Failure {
    code: String,
    detail: String,
}

fn fail(code: &str, detail: impl Into<String>) -> Failure {
    Failure { code: code.into(), detail: detail.into() }
}

impl From<WalletError> for Failure {
    fn from(error: WalletError) -> Self {
        let detail = format!("{error:?}");
        let code = detail
            .split(|c: char| !c.is_ascii_alphanumeric())
            .next()
            .unwrap_or("Wallet")
            .to_string();
        Failure { code, detail }
    }
}

/// Runs one JSON command. Never panics across the boundary: a panic becomes an answer.
pub fn call(request: &[u8]) -> Vec<u8> {
    let started = Instant::now();
    let mut answer = match std::panic::catch_unwind(AssertUnwindSafe(|| run(request))) {
        Ok(Ok(mut value)) => {
            value["ok"] = json!(true);
            value
        }
        Ok(Err(failure)) => json!({ "ok": false, "error": failure.code, "detail": failure.detail }),
        Err(panic) => {
            let detail = panic
                .downcast_ref::<&str>()
                .map(|text| text.to_string())
                .or_else(|| panic.downcast_ref::<String>().cloned())
                .unwrap_or_default();
            json!({ "ok": false, "error": "panic", "detail": detail })
        }
    };
    answer["ms"] = json!(started.elapsed().as_millis() as u64);
    serde_json::to_vec(&answer).unwrap_or_else(|_| br#"{"ok":false,"error":"encode"}"#.to_vec())
}

fn run(request: &[u8]) -> Result<Value, Failure> {
    let command: Command =
        serde_json::from_slice(request).map_err(|error| fail("badRequest", error.to_string()))?;
    match command {
        Command::NewKey { seed_file } => new_key(seed_file),
        Command::Open { account, seed, seed_file, edge, key_dir } => {
            open(account, seed, seed_file, edge, key_dir)
        }
        Command::Status { account } => with(&account, status),
        Command::Airdrop { account, lamports } => with(&account, |account| airdrop(account, lamports)),
        Command::Register { account } => with(&account, register),
        Command::Deposit { account, lamports } => with(&account, |account| deposit(account, lamports)),
        Command::Send { account, to, lamports } => with(&account, |account| send(account, &to, lamports)),
        Command::TransferPublic { account, to, lamports } => {
            with(&account, |account| transfer_public(account, &to, lamports))
        }
        Command::Balances { account } => with(&account, balances),
        Command::Activity { account } => with(&account, activity),
        Command::Prefetch { account } => with(&account, prefetch),
        Command::Close { account } => {
            let removed = accounts().lock().unwrap_or_else(PoisonError::into_inner).remove(&account);
            Ok(json!({ "closed": removed.is_some() }))
        }
    }
}

fn with(account: &str, action: impl FnOnce(&mut Account) -> Result<Value, Failure>) -> Result<Value, Failure> {
    let entry = accounts()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(account)
        .cloned()
        .ok_or_else(|| fail("notOpen", "open the account first"))?;
    let mut guard = entry.lock().unwrap_or_else(PoisonError::into_inner);
    action(&mut guard)
}

fn owner_of(key: &SigningKey) -> String {
    bs58::encode(key.verifying_key().as_bytes()).into_string()
}

fn new_key(seed_file: Option<String>) -> Result<Value, Failure> {
    let mut seed = Zeroizing::new([0u8; 32]);
    getrandom::getrandom(&mut seed[..]).map_err(|error| fail("noRandomness", error.to_string()))?;
    let owner = owner_of(&SigningKey::from_bytes(&seed));
    let seed_hex = Zeroizing::new(hex::encode(&seed[..]));
    match seed_file {
        Some(path) => {
            std::fs::write(&path, seed_hex.as_bytes()).map_err(|error| fail("storage", error.to_string()))?;
            Ok(json!({ "owner": owner }))
        }
        None => Ok(json!({ "owner": owner, "seed": seed_hex.as_str() })),
    }
}

fn open(
    account: String,
    seed: Option<String>,
    seed_file: Option<String>,
    edge: String,
    key_dir: String,
) -> Result<Value, Failure> {
    let seed_hex = Zeroizing::new(match (seed, seed_file) {
        (Some(seed), None) => seed,
        (None, Some(path)) => std::fs::read_to_string(path)
            .map_err(|error| fail("storage", error.to_string()))?
            .trim()
            .to_string(),
        _ => return Err(fail("badRequest", "give seed or seedFile")),
    });
    let mut seed = Zeroizing::new([0u8; 32]);
    hex::decode_to_slice(seed_hex.as_bytes(), &mut seed[..])
        .map_err(|_| fail("badSeed", "the seed is 32 bytes of hex"))?;
    let key = SigningKey::from_bytes(&seed);
    let owner = owner_of(&key);
    let edge = edge.trim_end_matches('/').to_string();
    http::Edge::parse(&edge).map_err(|message| fail("badEdge", message))?;
    std::fs::create_dir_all(&key_dir).map_err(|error| fail("storage", error.to_string()))?;

    let config = WalletConfig {
        rpc_url: format!("{edge}/spr/devnet/rpc"),
        indexer_url: format!("{edge}/spr/devnet/indexer"),
        proving_key_dir: key_dir,
        proving_key_url: Some(format!("{edge}/spr/keys")),
        proving_key_catalog: None,
        // On this device. No remote prover is configured, so a witness never leaves the phone.
        proving: None,
        prover_url: None,
        require_prover_tee: None,
        prover_tee_policy: None,
        prover_tee_network: None,
        prover_tee_policy_url: None,
        prover_sync_only: None,
        max_spend_inputs: Some(MAX_SPEND_INPUTS),
        reuse_notes_ms: None,
        // SOL only.
        mints: Some(Vec::new()),
        priority_fee_lamports: None,
    };
    // The wallet's shielded keys come from the practice key's signature over a fixed message.
    let signature = key.sign(&derivation_message(owner.clone())?).to_bytes().to_vec();
    let wallet = MobileWallet::open(config, owner.clone(), signature, http::transport())?;
    let registration = registration_name(wallet.registration_status()?);
    let shielded_address = wallet.shielded_address();
    accounts()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .insert(account, Arc::new(Mutex::new(Account { key, owner: owner.clone(), edge, wallet })));
    Ok(json!({ "owner": owner, "shieldedAddress": shielded_address, "registration": registration }))
}

fn registration_name(status: RegistrationStatus) -> &'static str {
    match status {
        RegistrationStatus::NotRegistered => "notRegistered",
        RegistrationStatus::Registered => "registered",
        RegistrationStatus::Conflict => "conflict",
    }
}

fn public_lamports(account: &Account) -> Result<u64, Failure> {
    let result = http::json_rpc(
        &account.edge,
        "/spr/devnet/rpc",
        &json!({ "jsonrpc": "2.0", "id": 1, "method": "getBalance", "params": [account.owner, { "commitment": "confirmed" }] }),
    )
    .map_err(|message| fail("rpc", message))?;
    result["value"].as_u64().ok_or_else(|| fail("rpc", "getBalance without a value"))
}

fn status(account: &mut Account) -> Result<Value, Failure> {
    let registration = registration_name(account.wallet.registration_status()?);
    Ok(json!({
        "owner": account.owner,
        "registration": registration,
        "publicLamports": public_lamports(account)?,
    }))
}

fn airdrop(account: &mut Account, lamports: u64) -> Result<Value, Failure> {
    let before = public_lamports(account)?;
    let request = json!({ "jsonrpc": "2.0", "id": 1, "method": "requestAirdrop", "params": [account.owner, lamports] });
    // The provider's devnet faucet first, the public one when it refuses.
    let signature = http::json_rpc(&account.edge, "/spr/devnet/rpc", &request)
        .or_else(|first| {
            http::json_rpc(&account.edge, "/rpc/devnet", &request).map_err(|second| format!("{first}; {second}"))
        })
        .map_err(|message| fail("faucet", message))?;
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        let now = public_lamports(account)?;
        if now > before {
            return Ok(json!({ "signature": signature, "publicLamports": now }));
        }
        if Instant::now() > deadline {
            return Err(fail("faucetTimeout", "the airdrop did not arrive within 60 s"));
        }
        std::thread::sleep(Duration::from_millis(1500));
    }
}

/// Signs `pending` with the practice key, the only signer this layer accepts.
fn sign(account: &Account, pending: &PreparedTransaction) -> Result<Vec<Vec<u8>>, Failure> {
    let signers = pending.signers();
    if signers.is_empty() || signers.iter().any(|signer| signer != &account.owner) {
        return Err(fail("unexpectedSigner", "the transaction asks another account to sign"));
    }
    let message = pending.message();
    Ok(signers.iter().map(|_| account.key.sign(&message).to_bytes().to_vec()).collect())
}

/// Refuses to sign a transaction that does something other than what was asked, or that
/// another account pays for.
fn expect(account: &Account, pending: &PreparedTransaction, wanted: &Operation) -> Result<(), Failure> {
    let operation = pending.operation();
    if &operation != wanted {
        return Err(fail("unexpectedOperation", format!("asked {wanted:?}, prepared {operation:?}")));
    }
    if pending.fee_payer() != account.owner {
        return Err(fail("unexpectedFeePayer", "the practice account must pay the fee"));
    }
    Ok(())
}

fn register(account: &mut Account) -> Result<Value, Failure> {
    let Some(pending) = account.wallet.prepare_registration(None, None)? else {
        return Ok(json!({ "registration": "registered", "alreadyRegistered": true }));
    };
    expect(account, &pending, &Operation::Registration)?;
    let signatures = sign(account, &pending)?;
    let signature = account.wallet.submit(&pending, signatures)?;
    Ok(json!({ "registration": "registered", "signature": signature }))
}

fn deposit(account: &mut Account, lamports: u64) -> Result<Value, Failure> {
    let started = Instant::now();
    let pending = account.wallet.prepare_deposit(None, lamports, None)?;
    expect(account, &pending, &Operation::Deposit { mint: None, amount: lamports, creates_spl_interface: false })?;
    let prepare_ms = started.elapsed().as_millis() as u64;
    let signatures = sign(account, &pending)?;
    let sent = Instant::now();
    let signature = account.wallet.submit(&pending, signatures)?;
    Ok(json!({ "signature": signature, "prepareMs": prepare_ms, "submitMs": sent.elapsed().as_millis() as u64 }))
}

fn send(account: &mut Account, to: &str, lamports: u64) -> Result<Value, Failure> {
    if to == account.owner {
        return Err(fail("selfPayment", "pay another account"));
    }
    let outputs = vec![Output::Private { recipient: to.to_string(), amount: lamports }];
    let started = Instant::now();
    // Builds the witness and proves it on this device (downloading the key the first time).
    let pending = account.wallet.prepare_spend(outputs.clone(), None, None, None, None)?;
    let prepare_ms = started.elapsed().as_millis() as u64;
    expect(account, &pending, &Operation::Spend { mint: None, outputs, created_token_accounts: Vec::new() })?;
    let signatures = sign(account, &pending)?;
    let sent = Instant::now();
    let signature = account.wallet.submit(&pending, signatures)?;
    Ok(json!({ "signature": signature, "prepareMs": prepare_ms, "submitMs": sent.elapsed().as_millis() as u64 }))
}

fn rpc(account: &Account, method: &str, params: Value) -> Result<Value, Failure> {
    http::json_rpc(
        &account.edge,
        "/spr/devnet/rpc",
        &json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }),
    )
    .map_err(|message| fail("rpc", message))
}

fn base58_32(text: &str, what: &str) -> Result<[u8; 32], Failure> {
    let bytes = bs58::decode(text).into_vec().map_err(|_| fail("badAddress", format!("{what} is not base58")))?;
    bytes.try_into().map_err(|_| fail("badAddress", format!("{what} is not 32 bytes")))
}

/// A legacy message with one System Program transfer: `from` signs and pays the fee.
fn transfer_message(from: &[u8; 32], to: &[u8; 32], lamports: u64, blockhash: &[u8; 32]) -> Vec<u8> {
    let mut message = vec![1, 0, 1, 3]; // 1 signer, 0 read-only signed, 1 read-only unsigned; 3 keys
    message.extend_from_slice(from);
    message.extend_from_slice(to);
    message.extend_from_slice(&[0u8; 32]); // System Program
    message.extend_from_slice(blockhash);
    message.extend_from_slice(&[1, 2, 2, 0, 1, 12]); // 1 instruction: program 2, accounts [0, 1], 12 bytes
    message.extend_from_slice(&2u32.to_le_bytes()); // SystemInstruction::Transfer
    message.extend_from_slice(&lamports.to_le_bytes());
    message
}

fn transfer_public(account: &mut Account, to: &str, lamports: u64) -> Result<Value, Failure> {
    if to == account.owner {
        return Err(fail("selfPayment", "pay another account"));
    }
    let recipient = base58_32(to, "the recipient")?;
    let latest = rpc(account, "getLatestBlockhash", json!([{ "commitment": "confirmed" }]))?;
    let blockhash = base58_32(latest["value"]["blockhash"].as_str().unwrap_or_default(), "the blockhash")?;
    let message = transfer_message(account.key.verifying_key().as_bytes(), &recipient, lamports, &blockhash);
    let signature = account.key.sign(&message).to_bytes();
    let mut transaction = vec![1u8];
    transaction.extend_from_slice(&signature);
    transaction.extend_from_slice(&message);
    let started = Instant::now();
    let sent = rpc(
        account,
        "sendTransaction",
        json!([bs58::encode(&transaction).into_string(), { "encoding": "base58", "preflightCommitment": "confirmed" }]),
    )?;
    let id = sent.as_str().unwrap_or_default().to_string();
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        let statuses = rpc(account, "getSignatureStatuses", json!([[id]]))?;
        let status = &statuses["value"][0];
        if !status["err"].is_null() {
            return Err(fail("transferFailed", status["err"].to_string()));
        }
        if matches!(status["confirmationStatus"].as_str(), Some("confirmed" | "finalized")) {
            return Ok(json!({ "signature": id, "confirmMs": started.elapsed().as_millis() as u64 }));
        }
        if Instant::now() > deadline {
            return Err(fail("transferTimeout", format!("{id} not confirmed within 60 s")));
        }
        std::thread::sleep(Duration::from_millis(800));
    }
}

fn balances(account: &mut Account) -> Result<Value, Failure> {
    let balances = account.wallet.balances()?;
    let private: Vec<Value> = balances
        .iter()
        .map(|balance| {
            json!({ "mint": balance.mint, "lamports": balance.amount, "notes": balance.notes, "reserved": balance.reserved })
        })
        .collect();
    Ok(json!({ "private": private, "publicLamports": public_lamports(account)? }))
}

fn activity(account: &mut Account) -> Result<Value, Failure> {
    let entries: Vec<Value> = account
        .wallet
        .activity()?
        .iter()
        .map(|entry| {
            json!({
                "kind": format!("{:?}", entry.kind),
                "mint": entry.mint,
                "lamports": entry.amount,
                "signature": entry.signature,
                "slot": entry.slot,
                "blockTime": entry.block_time,
                "recipients": entry.recipients,
            })
        })
        .collect();
    Ok(json!({ "activity": entries }))
}

fn prefetch(account: &mut Account) -> Result<Value, Failure> {
    let keys = account.wallet.proving_keys();
    // A payment has two outputs: the payment and the change.
    let names = keys.needed(MAX_SPEND_INPUTS, vec![2], 0)?;
    let started = Instant::now();
    let complete = keys.prefetch(names.clone(), |_| Box::pin(async { true }))?;
    let status: Vec<Value> = keys
        .status()
        .iter()
        .filter(|key| names.contains(&key.name))
        .map(|key| json!({ "name": key.name, "size": key.size, "downloaded": key.downloaded }))
        .collect();
    Ok(json!({ "complete": complete, "keys": status, "downloadMs": started.elapsed().as_millis() as u64 }))
}
