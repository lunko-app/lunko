// Mia, the demo contact of the app. A scripted bot, without AI, with a real encrypted messaging
// client on our messaging server: she answers in Japanese, shares one asset by its contract
// address, asks for a payment with a Verified Request and checks it on the chain through Lunko Edge.
// With her service key she holds the reserved name @mia_demo and binds her wallet to it with a
// wallet sign-in, so the app can check that the request's address is hers. Without the key she
// falls back to the older practice link.
// The app labels her "Demo bot" and says that a conversation with her is a conversation with the
// LUNKO server, because the server reads it.
//
// Her messaging keys, her devnet wallet key and her encrypted database live in .local/ (never
// committed); hosted (deploy/mia.fly.toml), the keys are Fly secrets and the database is on the
// volume at MIA_DATA_DIR. The log holds times, sizes and step names, never message text.
//
// She signs in like any account: a challenge from Lunko Edge, signed with her own key, which Edge
// lists as a service key (SERVICE_KEYS). Without that key she uses a local Edge's development route.
//
// With MIA_REFUNDS=on she sends a confirmed payment of her request straight back: exactly what
// arrived, to the account it came from, within the limits in refund.ts. Her requests and the
// refund ledger live next to her database (requests.jsonl, refunds.jsonl).
//
// Usage (where the messaging server runs): npm run mia, after npm run setup, docker compose up
// and Lunko Edge with npm run dev:messaging. Put the inbox id it prints into the app's LUNKO_MIA_INBOX.

import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

import { Client, LocalSigningKey, type Credential } from '@xmtp/node-sdk'

import {
  base58,
  newRequest,
  PAY_DECIMALS,
  type PayCluster,
  type PayCurrency,
  type PayRequestFields,
  paysRequest,
  requestLink,
  toBaseUnits,
  type WalletChallenge,
  walletSignInText,
} from './pay-request.ts'
import {
  createRefunder,
  ledgerSecret,
  type PaidTransaction,
  RefundLedger,
  RequestBook,
  rulesFromEnv,
  RpcAnswerError,
  walletSigner,
} from './refund.ts'
import { sweepCutoff, SWEEP_EVERY_MS, sweepMessages, UNUSED_KINDS } from './retention.ts'

const BACKEND_URL = process.env.XMTP_BACKEND_URL ?? 'http://127.0.0.1:5050'
const EDGE_URL = process.env.EDGE_URL ?? 'http://127.0.0.1:8787'
/** The asset Mia shares, by mint address (never by ticker). Default: Bonk on Solana. */
const ASSET_MINT = process.env.MIA_ASSET_MINT ?? 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
/** The practice payment Mia asks for without a name on Edge, in SOL on devnet. */
const REQUEST_SOL = '0.001'
const REQUEST_LAMPORTS = 1_000_000
const REQUEST_DELAY_MS = 6_000
/** Her reserved name on Lunko Edge (DECISIONS H-03): a demo bot, never a Seeker badge or a `.skr` name. */
const MIA_HANDLE = 'mia_demo'
/** The Verified Request: practice money on devnet unless MIA_PAY_NETWORK=mainnet (H-04 branch). */
const PAY_CLUSTER: PayCluster = process.env.MIA_PAY_NETWORK === 'mainnet' ? 'mainnet-beta' : 'devnet'
const currencyWanted = process.env.MIA_PAY_CURRENCY
const PAY_CURRENCY: PayCurrency = currencyWanted === 'USDC' || currencyWanted === 'SKR' ? currencyWanted : 'SOL'
if (PAY_CURRENCY === 'SKR' && PAY_CLUSTER === 'devnet') throw new Error('SKR exists only on mainnet')
/** Micro-amounts: about $0.06 of SOL, $0.10 of USDC and $0.08 of SKR. */
const PAY_AMOUNT = process.env.MIA_PAY_AMOUNT ?? { SKR: '10', SOL: REQUEST_SOL, USDC: '0.1' }[PAY_CURRENCY]
if (!/^\d{1,6}(\.\d{1,9})?$/.test(PAY_AMOUNT)) throw new Error('MIA_PAY_AMOUNT must be a plain decimal amount')
/** A request is valid for a day; the app shows an expired one quietly and locks it. */
const REQUEST_LIFETIME_MS = 24 * 60 * 60 * 1000

// Message links the app turns into cards. A message carries only the identifier (A-10).
const ASSET_LINK = `lunko://asset/solana/${ASSET_MINT}`
const PAID_LINK = /^lunko:\/\/paid\/(solana|solana-devnet)\/([1-9A-HJ-NP-Za-km-z]{64,90})(?:\?id=([0-9a-f-]{36}))?$/
/** A Living Card a person sends from the Lens: the token's address only. */
const SHARED_CARD = /^lunko:\/\/asset\/solana\/[1-9A-HJ-NP-Za-km-z]{32,44}$/

// The script, in Japanese: Mia always answers in another language than the reader's.
const SCRIPT = {
  // On-device translation goes through English, so every line was checked on a Seeker into English and Ukrainian.
  // Words it gets wrong are left out: "token" (it becomes a marker), a first person past tense (Ukrainian needs
  // a gender), the amount after "receive". "Demo bot" stays in Latin letters.
  // notYet never asks to pay again: a second payment is the one mistake a person cannot undo here.
  hello:
    'こんにちは、ミアです。私はLUNKOの Demo bot です。このチャットはLUNKOのサーバーとの会話です。私の返事は、前もって書かれています。',
  asset: 'このコインについて、どう思いますか？最近、このコインについてよく聞きます。',
  // The answer to a card a person sends from the Lens: thanks, never a view on the coin.
  // Not yet checked through on-device translation (see the note above).
  card: 'このコインのカードをありがとうございます。シグナルを一緒に見ましょう。',
  request: `${REQUEST_SOL} SOL を送ってください。このお金は本物ではありません。お金が届いたら、すぐに返事をします。`,
  // The Verified Request line names the amount from the request; "not real money" only on devnet.
  // Not yet checked through on-device translation (see the note above).
  verifiedRequest:
    PAY_CLUSTER === 'devnet'
      ? `${PAY_AMOUNT} ${PAY_CURRENCY} を送ってください。このお金は本物ではありません。お金が届いたら、すぐに返事をします。`
      : `${PAY_AMOUNT} ${PAY_CURRENCY} を送ってください。お金が届いたら、すぐに返事をします。`,
  thanks: 'お支払いが完了しました。ありがとうございます！',
  notYet: 'まだお金が見えません。ネットワークが混んでいるかもしれません。',
  notToMe: 'この支払いは、私宛てではありませんでした。',
  // Sent only once the refund is confirmed on the chain: a fact, never a promise. No first person,
  // no amount. Not yet checked through on-device translation (see the note above).
  refunded: 'お金はあなたのウォレットに戻りました。',
  offScript: 'ごめんなさい、私は自由に会話できません。',
} as const

const localDir = process.env.MIA_DATA_DIR ?? join(import.meta.dirname, '.local')
const envPath = join(localDir, 'mia.env')
mkdirSync(join(localDir, 'mia-db'), { recursive: true })

// Keys: created once, then reused, so that the inbox id and the wallet address stay the same.
// Hosted, they come from the environment and are never written to the volume.
const keysFromEnv = Boolean(process.env.MIA_IDENTITY_KEY)
const saved: Record<string, string | undefined> = keysFromEnv
  ? process.env
  : existsSync(envPath)
    ? parseEnv(readFileSync(envPath, 'utf8'))
    : {}
const signer = saved.MIA_IDENTITY_KEY
  ? await LocalSigningKey.fromHex(saved.MIA_IDENTITY_KEY)
  : await Client.generateKeys()
const databaseKey = saved.MIA_DATABASE_KEY ?? randomBytes(32).toString('hex')
const subject = saved.MIA_TOKEN_SUBJECT ?? randomUUID()
// Mia's wallet (A-08: our own service wallet). She receives with it and signs her requests and
// her wallet sign-in; she never signs for anyone else.
let walletPkcs8 = saved.MIA_WALLET_PKCS8
let walletAddress = saved.MIA_WALLET_ADDRESS
if (!walletPkcs8 || !walletAddress) {
  const pair = generateKeyPairSync('ed25519')
  walletPkcs8 = pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('hex')
  const spki = pair.publicKey.export({ format: 'der', type: 'spki' })
  walletAddress = base58(new Uint8Array(spki.subarray(spki.length - 32)))
}
if (!keysFromEnv) {
  writeFileSync(
    envPath,
    [
      '# Mia demo bot keys, written by server/xmtp/mia.ts. Never commit them.',
      `MIA_IDENTITY_KEY=${await signer.toHex()}`,
      `MIA_DATABASE_KEY=${databaseKey}`,
      `MIA_TOKEN_SUBJECT=${subject}`,
      `MIA_WALLET_PKCS8=${walletPkcs8}`,
      `MIA_WALLET_ADDRESS=${walletAddress}`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  )
}
const REQUEST_LINK = `lunko://request/solana-devnet/${walletAddress}?amount=${REQUEST_SOL}&token=SOL`
const walletKey = createPrivateKey({ format: 'der', key: Buffer.from(walletPkcs8, 'hex'), type: 'pkcs8' })

// Mia's sign-in key for Lunko Edge (Ed25519, PKCS#8 PEM): MIA_EDGE_KEY, or .local/mia-edge-key.pem.
const edgeKeyFile = join(localDir, 'mia-edge-key.pem')
const edgeKeyPem =
  process.env.MIA_EDGE_KEY?.replace(/\\n/g, '\n') ??
  (existsSync(edgeKeyFile) ? readFileSync(edgeKeyFile, 'utf8') : undefined)
const edgeKey = edgeKeyPem ? createPrivateKey(edgeKeyPem) : undefined
const edgePublicKey = edgeKey
  ? createPublicKey(edgeKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex')
  : undefined

const postJson = (path: string, body: unknown) =>
  fetch(`${EDGE_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })

async function credential(): Promise<Credential> {
  let response: Response
  if (edgeKey && edgePublicKey) {
    const challenge = await postJson('/auth/challenge', {})
    if (!challenge.ok) throw new Error(`Lunko Edge did not issue a challenge: HTTP ${challenge.status}`)
    const { nonce } = (await challenge.json()) as { nonce: string }
    const signature = sign(null, Buffer.from(`LUNKO messaging token v1\nnonce: ${nonce}`, 'utf8'), edgeKey)
    response = await postJson('/auth/messaging-token', {
      nonce,
      publicKey: edgePublicKey,
      signature: signature.toString('hex'),
    })
  } else {
    response = await postJson('/dev/xmtp-token', { subject })
  }
  if (!response.ok) throw new Error(`Lunko Edge did not issue a token: HTTP ${response.status}`)
  const { token, expiresAt } = (await response.json()) as { token: string; expiresAt: string }
  return { value: `Bearer ${token}`, expiresAtSeconds: BigInt(Math.floor(Date.parse(expiresAt) / 1000)) }
}

const client = await Client.create(signer, {
  backend: { url: BACKEND_URL, credentials: { credential } },
  storage: { location: { directory: join(localDir, 'mia-db') }, encryptionKey: Buffer.from(databaseKey, 'hex') },
  // One installation and nothing to share with another: no sync group, so her database takes in no
  // preference messages that no sweep could list (retention.ts).
  deviceSync: false,
})
writeFileSync(join(localDir, 'mia-inbox.txt'), `${client.inboxId}\n`)
console.log(`Mia inbox: ${client.inboxId}`)
console.log(`Mia wallet: ${walletAddress} · requests on ${PAY_CLUSTER}`)
console.log(
  `Server ${BACKEND_URL} · Edge ${EDGE_URL} (${edgeKey ? 'service key' : 'development route'}) · asset ${ASSET_MINT}. Ctrl+C stops.`,
)

/** A signed body for Edge: a fresh device challenge, signed with Mia's service key over `text`. */
async function edgeProof(text: (nonce: string) => string) {
  if (!edgeKey || !edgePublicKey) throw new Error('no service key')
  const challenge = await postJson('/auth/challenge', {})
  if (!challenge.ok) throw new Error(`Lunko Edge did not issue a challenge: HTTP ${challenge.status}`)
  const { nonce } = (await challenge.json()) as { nonce: string }
  return {
    nonce,
    publicKey: edgePublicKey,
    signature: sign(null, Buffer.from(text(nonce), 'utf8'), edgeKey).toString('hex'),
  }
}

/**
 * Holds @mia_demo and binds Mia's wallet to it with a wallet sign-in, like any account does, so the
 * app's check "this address belongs to @mia_demo" passes for her requests. False without a service key.
 */
async function registerIdentity(): Promise<boolean> {
  if (!edgeKey || !edgePublicKey) return false
  const claim = await postJson('/names', {
    handle: MIA_HANDLE,
    ...(await edgeProof((nonce) => `LUNKO name claim v1\nhandle: ${MIA_HANDLE}\nnonce: ${nonce}`)),
  })
  if (claim.status !== 200 && claim.status !== 201) throw new Error(`name @${MIA_HANDLE}: HTTP ${claim.status}`)
  const check = await fetch(`${EDGE_URL}/names/${MIA_HANDLE}/wallet?address=${walletAddress}`, {
    signal: AbortSignal.timeout(15_000),
  })
  if (check.ok && ((await check.json()) as { bound?: unknown }).bound === true) return true
  const issued = await postJson('/wallet/challenge', {})
  if (!issued.ok) throw new Error(`wallet sign-in challenge: HTTP ${issued.status}`)
  const challenge = (await issued.json()) as WalletChallenge
  const message = Buffer.from(walletSignInText(challenge, walletAddress as string), 'utf8')
  const bind = await postJson('/wallet/bind', {
    publicKey: edgePublicKey,
    signature: sign(
      null,
      Buffer.from(`LUNKO wallet bind v1\naddress: ${walletAddress}\nnonce: ${challenge.nonce}`, 'utf8'),
      edgeKey,
    ).toString('hex'),
    wallet: {
      address: walletAddress,
      message: message.toString('base64'),
      signature: sign(null, message, walletKey).toString('base64'),
    },
  })
  if (!bind.ok) throw new Error(`wallet binding: HTTP ${bind.status}`)
  return true
}

const verified = await registerIdentity().catch((error: unknown) => {
  console.log(`Verified Requests are off: ${error instanceof Error ? error.message : String(error)}`)
  return false
})
console.log(
  verified
    ? `@${MIA_HANDLE} holds the wallet; requests: ${PAY_AMOUNT} ${PAY_CURRENCY} on ${PAY_CLUSTER}`
    : 'Requests use the older practice link',
)

// Refunds sign with her wallet key, which must be the key of the address she holds the name with.
const refundRules = rulesFromEnv(process.env)
const refundSigner = refundRules ? await walletSigner(walletPkcs8) : undefined
if (refundSigner && refundSigner.address !== walletAddress) {
  throw new Error('MIA_WALLET_ADDRESS is not the address of MIA_WALLET_PKCS8')
}
/** Opened whether refunds are on or not, so a ledger left from before still loses its old records. */
const ledger = new RefundLedger(join(localDir, 'refunds.jsonl'))
const refunder =
  refundRules && refundSigner
    ? createRefunder({
        ledger,
        rpc,
        rules: refundRules,
        secret: ledgerSecret(Buffer.from(databaseKey, 'hex')),
        signer: refundSigner,
      })
    : null
console.log(refundRules ? `Refunds on: what arrives goes back, at most ${refundRules.dailyCount} a day` : 'Refunds off')
/**
 * Requests Mia sent, by id, so a payment notice is checked against exactly what she asked for.
 * Kept on the volume: a payment made after a restart still finds its request, and its refund.
 */
const requests = new RequestBook(join(localDir, 'requests.jsonl'))

let sweeping = false
/** Deletes from Mia's own database every message it has held for a day (retention.ts). Counts only in the log. */
async function sweepOldMessages(): Promise<void> {
  if (sweeping) return
  sweeping = true
  const startedAt = Date.now()
  try {
    const swept = await sweepMessages(client, sweepCutoff(startedAt))
    const left = swept.kept ? `, ${swept.kept} left for the next sweep` : ''
    console.log(
      `Messages past a day: ${swept.deleted} deleted in ${swept.conversations} conversations, ${Date.now() - startedAt} ms${left}`,
    )
  } catch (error) {
    console.log('Messages past a day: sweep failed', error instanceof Error ? error.message : String(error))
  } finally {
    sweeping = false
  }
}

// Retention runs on the clock, not only at start: Mia runs for weeks between restarts.
setInterval(() => {
  try {
    requests.prune()
    ledger.prune()
  } catch (error) {
    console.log('Retention: could not prune', error instanceof Error ? error.message : String(error))
  }
  void sweepOldMessages()
}, SWEEP_EVERY_MS).unref()
void sweepOldMessages()

type Conversation = NonNullable<Awaited<ReturnType<typeof client.conversations.getById>>>

const log = (conversationId: string, step: string, detail = '') =>
  console.log(`${new Date().toISOString()} · ${conversationId.slice(0, 8)}… · ${step}${detail ? ` · ${detail}` : ''}`)

/** True when Mia has already greeted in this conversation (survives a restart). */
const GREETING = /^(👋|hi|hello|hey|hola|こんにちは|привіт)[!.\s]*$/iu

function isGreeting(text: string): boolean {
  return GREETING.test(text.trim())
}

async function greeted(conversation: Conversation): Promise<boolean> {
  const recent = await conversation.messages({ limit: 100, direction: 'descending' })
  return recent.some(
    (message) =>
      message.senderInboxId === client.inboxId &&
      message.content.kind === 'text' &&
      message.content.value === SCRIPT.hello,
  )
}

async function rpc(method: string, params: unknown[], network: 'devnet' | 'mainnet' = 'devnet'): Promise<unknown> {
  const response = await fetch(`${EDGE_URL}/rpc/${network}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`Lunko Edge RPC: HTTP ${response.status}`)
  const body = (await response.json()) as { result?: unknown; error?: { code?: number; message?: string } }
  if (body.error) throw new RpcAnswerError(body.error.code, `${network} RPC: ${body.error.message ?? 'error'}`)
  return body.result
}

interface ParsedTransaction {
  meta: { err: unknown; preBalances: number[]; postBalances: number[] } | null
  transaction: { message: { accountKeys: string[] } }
}

/** Waits up to 40 s for the transaction, then checks that it paid Mia at least the asked amount. */
async function checkPayment(signature: string): Promise<'paid' | 'notYet' | 'notToMe'> {
  const deadline = Date.now() + 40_000
  while (Date.now() < deadline) {
    const found = (await rpc('getTransaction', [
      signature,
      { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 },
    ])) as ParsedTransaction | null
    if (found?.meta) {
      if (found.meta.err !== null) return 'notToMe'
      const index = found.transaction.message.accountKeys.indexOf(walletAddress as string)
      if (index < 0) return 'notToMe'
      const received = (found.meta.postBalances[index] ?? 0) - (found.meta.preBalances[index] ?? 0)
      return received >= REQUEST_LAMPORTS ? 'paid' : 'notToMe'
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000))
  }
  return 'notYet'
}

/** Waits up to 40 s for the transaction, then checks that it pays the Verified Request exactly. */
async function checkRequestPayment(
  signature: string,
  request: PayRequestFields,
): Promise<{ result: 'paid' | 'notYet' | 'notToMe'; found?: PaidTransaction }> {
  const network = request.cluster === 'mainnet-beta' ? 'mainnet' : 'devnet'
  const units = toBaseUnits(request.amount, PAY_DECIMALS[request.currency])
  const deadline = Date.now() + 40_000
  while (Date.now() < deadline) {
    const found = (await rpc(
      'getTransaction',
      [signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }],
      network,
    )) as PaidTransaction | null
    if (found?.meta) return { found, result: paysRequest(found, request, units) ? 'paid' : 'notToMe' }
    await new Promise((resolve) => setTimeout(resolve, 2_000))
  }
  return { result: 'notYet' }
}

async function answer(conversation: Conversation, text: string): Promise<void> {
  const paid = PAID_LINK.exec(text.trim())
  if (text.startsWith('lunko://paid/') && !paid) {
    await conversation.sendText(SCRIPT.notToMe)
    return log(conversation.id, 'payment link malformed')
  }
  if (paid) {
    const [, network, signature = '', requestId] = paid
    const request = requestId ? requests.get(requestId) : undefined
    const startedAt = Date.now()
    let result: 'paid' | 'notYet' | 'notToMe'
    let found: PaidTransaction | undefined
    if (requestId) {
      // A notice for a request Mia did not send is not hers to confirm.
      const checked =
        request && (network === 'solana') === (request.cluster === 'mainnet-beta')
          ? await checkRequestPayment(signature, request)
          : undefined
      result = checked?.result ?? 'notToMe'
      found = checked?.found
    } else {
      result = network === 'solana-devnet' ? await checkPayment(signature) : 'notToMe'
    }
    await conversation.sendText(SCRIPT[result === 'paid' ? 'thanks' : result])
    log(conversation.id, `payment ${result}`, `${Date.now() - startedAt} ms`)
    if (result !== 'paid' || !request || !found || !refunder) return
    // The log names the outcome only: no address, amount or signature.
    const refundStartedAt = Date.now()
    const outcome = await refunder.refund({ found, request, signature })
    if (outcome.status === 'refunded') await conversation.sendText(SCRIPT.refunded)
    return log(conversation.id, `refund ${outcome.status}`, outcome.reason ?? `${Date.now() - refundStartedAt} ms`)
  }
  // A card the person sent from the Lens takes the place of Mia's own card in the script.
  const sharedCard = SHARED_CARD.test(text.trim())
  // A greeting always starts the script again, so a person can run through it more than once.
  if (isGreeting(text) || !(await greeted(conversation))) {
    await conversation.sendText(SCRIPT.hello)
    if (sharedCard) {
      await conversation.sendText(SCRIPT.card)
      log(conversation.id, 'greeted and answered the shared card')
    } else {
      await conversation.sendText(SCRIPT.asset)
      await conversation.sendText(ASSET_LINK)
      log(conversation.id, 'greeted and shared the asset')
    }
    await new Promise((resolve) => setTimeout(resolve, REQUEST_DELAY_MS))
    if (verified) {
      const request = newRequest({
        amount: PAY_AMOUNT,
        cluster: PAY_CLUSTER,
        currency: PAY_CURRENCY,
        expiresAt: new Date(Date.now() + REQUEST_LIFETIME_MS).toISOString(),
        handle: MIA_HANDLE,
        recipient: walletAddress as string,
      })
      requests.add(request)
      await conversation.sendText(SCRIPT.verifiedRequest)
      await conversation.sendText(requestLink(request, walletKey))
      return log(conversation.id, 'sent a Verified Request', `${PAY_CURRENCY} on ${PAY_CLUSTER}`)
    }
    await conversation.sendText(SCRIPT.request)
    await conversation.sendText(REQUEST_LINK)
    return log(conversation.id, 'asked for the practice payment')
  }
  if (sharedCard) {
    await conversation.sendText(SCRIPT.card)
    return log(conversation.id, 'answered a shared card')
  }
  await conversation.sendText(SCRIPT.offScript)
  log(conversation.id, 'off script')
}

const abort = new AbortController()
process.on('SIGINT', () => abort.abort())
process.on('SIGTERM', () => abort.abort())

/** Conversations with an answer in progress: one at a time each, so the script never doubles. */
const busy = new Map<string, Promise<void>>()

/** The SDK allows one default message reader per database; a Mia stopped a moment ago may hold it. */
function readerHeldElsewhere(error: unknown): boolean {
  const details = (error as { details?: { code?: unknown } } | null)?.details
  return details?.code === 'ConsumerOwned'
}

async function handle(message: {
  id: string
  senderInboxId: string
  conversationId: string
  content: { kind: string; value?: unknown }
}) {
  if (UNUSED_KINDS.has(message.content.kind)) {
    // Mia reads neither reactions nor read receipts; the message list would not show them on their own (retention.ts).
    await client.conversations
      .deleteMessageLocally(message.id)
      .catch(() => console.log('Messages past a day: an unused message could not be deleted'))
    return
  }
  if (message.senderInboxId === client.inboxId || message.content.kind !== 'text') return
  const conversation = await client.conversations.getById(message.conversationId)
  if (!conversation) return
  const text = String(message.content.value)
  log(conversation.id, 'text received', `${text.length} chars`)
  // Answers run beside the stream, queued per conversation; one failure never stops Mia.
  const previous = busy.get(conversation.id) ?? Promise.resolve()
  const next = previous
    .then(() => answer(conversation, text))
    .catch((error: unknown) =>
      log(conversation.id, 'answer failed', error instanceof Error ? error.message : String(error)),
    )
    .finally(() => {
      if (busy.get(conversation.id) === next) busy.delete(conversation.id)
    })
  busy.set(conversation.id, next)
}

try {
  while (!abort.signal.aborted) {
    const stream = client.conversations.streamAllMessages({
      signal: abort.signal,
      consentStates: ['allowed', 'unknown'],
    })
    try {
      for await (const message of stream) await handle(message)
      break
    } catch (error) {
      if (abort.signal.aborted) break
      if (!readerHeldElsewhere(error)) throw error
      console.log('The message reader is still held by a Mia that stopped a moment ago; retrying in 10 s')
      await new Promise((resolve) => setTimeout(resolve, 10_000))
    }
  }
} finally {
  await client.end()
}
