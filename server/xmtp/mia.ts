// Mia, the demo contact of the app. A scripted bot, without AI, with a real encrypted messaging
// client on our messaging server: she writes in English, and in Ukrainian to a reader of English
// (script.ts), shares one asset by its contract address, asks for a payment with a Verified Request
// and checks it on the chain through Lunko Edge.
// With her service key she holds the reserved name @mia_demo and binds her wallet to it with a
// wallet sign-in, so the app can check that the request's address is hers. Without the key she
// falls back to the older practice link.
// The app labels her "Demo bot" and says that a conversation with her is a conversation with the
// LUNKO server, because the server reads it.
//
// Her messaging keys, her wallet key and her encrypted database live in .local/ (never committed);
// hosted (deploy/mia.fly.toml), the keys are Fly secrets and the database is on the volume at
// MIA_DATA_DIR. The log holds times, sizes and step names, never message text.
//
// She signs in like any account: a challenge from Lunko Edge, signed with her own key, which Edge
// lists as a service key (SERVICE_KEYS). Without that key she uses a local Edge's development route.
//
// Money (money.ts): with MIA_REFUNDS=on she asks for a micro-amount of real money on
// mainnet and sends a confirmed payment straight back: exactly what arrived, to the account it came
// from, within the limits in refund.ts. She asks in practice money on devnet when the person's app
// is set to it, and whenever she could not send real money back. Her requests and the refund ledger
// live next to her database (requests.jsonl, refunds.jsonl). With MIA_HEALTH_PORT she answers
// GET /health for the uptime check (health.ts).
//
// Usage (where the messaging server runs): npm run mia, after npm run setup, docker compose up
// and Lunko Edge with npm run dev:messaging. Put the inbox id it prints into the app's LUNKO_MIA_INBOX.

import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

import { Client, LocalSigningKey, type Credential } from '@xmtp/node-sdk'

import { edgeWatchFromEnv, startEdgeWatch } from './edge-watch.ts'
import { FUNDS_EVERY_MS, fundsWatch, healthAnswer, serveHealth } from './health.ts'
import { hostedSettingsProblems, isHosted } from './hosted.ts'
import { chooseMoney, greeting, helloReader, moneyFromEnv, quotaSecret, RealMoneyQuota } from './money.ts'
import {
  base58,
  newRequest,
  PAY_DECIMALS,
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
import { failureName, keepRetention, RETENTION_CLIENT_OPTIONS } from './retention.ts'
import { helloLanguage, SCRIPTS, type ScriptLanguage, writesFor } from './script.ts'
import { readMessages } from './stream.ts'

// Hosted, a missing or unreadable setting stops her before anything is made or written (hosted.ts).
// Locally, missing keys are made and saved in .local/, as before.
const hostedProblems = isHosted(process.env) ? hostedSettingsProblems(process.env) : []
if (hostedProblems.length > 0) {
  for (const problem of hostedProblems) console.error(`Mia cannot start hosted: ${problem}`)
  process.exit(1)
}

const BACKEND_URL = process.env.XMTP_BACKEND_URL ?? 'http://127.0.0.1:5050'
const EDGE_URL = process.env.EDGE_URL ?? 'http://127.0.0.1:8787'
/** The asset Mia shares, by mint address (never by ticker). Default: Bonk on Solana. */
const ASSET_MINT = process.env.MIA_ASSET_MINT ?? 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
/** The practice payment Mia asks for without a name on Edge, in SOL on devnet. */
const REQUEST_SOL = '0.001'
const REQUEST_LAMPORTS = 1_000_000
const REQUEST_DELAY_MS = 6_000
/** Her reserved name on Lunko Edge: a demo bot, never a Seeker badge or a `.skr` name. */
const MIA_HANDLE = 'mia_demo'
/** Refunds on (MIA_REFUNDS=on) or null; real money needs them (money.ts). */
const refundRules = rulesFromEnv(process.env)
/** The money of her Verified Requests: real money when she can send it back, practice money otherwise. */
const MONEY = moneyFromEnv(process.env, refundRules)
/** A request is valid for a day; the app shows an expired one quietly and locks it. */
const REQUEST_LIFETIME_MS = 24 * 60 * 60 * 1000

// Message links the app turns into cards. A message carries only the identifier.
const ASSET_LINK = `lunko://asset/solana/${ASSET_MINT}`
const PAID_LINK = /^lunko:\/\/paid\/(solana|solana-devnet)\/([1-9A-HJ-NP-Za-km-z]{64,90})(?:\?id=([0-9a-f-]{36}))?$/
/** A Living Card a person sends from the Lens: the token's address only. */
const SHARED_CARD = /^lunko:\/\/asset\/solana\/[1-9A-HJ-NP-Za-km-z]{32,44}$/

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
// Mia's wallet (our own service wallet). She receives with it and signs her requests and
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

// Health (health.ts): up before her client, so the uptime check reads "down" until her stream opens.
/** True while her message stream is open. */
let streaming = false
/** Her wallet against a day of refunds (refund.ts funds()); set once the refunder exists, with real money on. */
let funds: ReturnType<typeof fundsWatch> | null = null
const healthPort = Number(process.env.MIA_HEALTH_PORT ?? '')
const health =
  Number.isInteger(healthPort) && healthPort > 0
    ? serveHealth(
        healthPort,
        () => healthAnswer({ funds: funds?.current() ?? 'unknown', realMoney: MONEY.real !== null, streaming }),
        console.log,
      )
    : null

// Her watch over Lunko Edge (edge-watch.ts): before her client, so a round runs even when her messaging
// cannot start (its sign-in comes from Edge). Off without its Telegram secrets.
const edgeWatch = edgeWatchFromEnv(process.env, localDir, EDGE_URL)
const watch = edgeWatch.settings ? startEdgeWatch(edgeWatch.settings) : null
if (!edgeWatch.settings) console.log(`Edge watch off: ${edgeWatch.off}`)

/**
 * Stops her with `code` once the Edge watch's round under way is over (at most a minute), so that every
 * start the platform makes adds a round to the watch's saved state, and starts in a row tell a down Edge
 * once one comes some minutes after the first that saw it (edge-watch.ts).
 */
async function exitAfterWatch(code: number): Promise<never> {
  await watch?.settle()
  process.exit(code)
}

const client = await Client.create(signer, {
  // No device sync: her database takes in no preference messages that no pass could list (retention.ts).
  ...RETENTION_CLIENT_OPTIONS,
  backend: { url: BACKEND_URL, credentials: { credential } },
  storage: { location: { directory: join(localDir, 'mia-db') }, encryptionKey: Buffer.from(databaseKey, 'hex') },
}).catch((error: unknown) => {
  // Named by kind only; exit code 1 lets the platform start her again.
  console.log(`Mia's messaging did not start: ${failureName(error)}`)
  return exitAfterWatch(1)
})
writeFileSync(join(localDir, 'mia-inbox.txt'), `${client.inboxId}\n`)
console.log(`Mia inbox: ${client.inboxId}`)
console.log(`Mia wallet: ${walletAddress} · real money ${MONEY.real ? 'on' : 'off'}`)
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
  // The name and the address in the body: a path or a query sits in the hosting provider's request log.
  const check = await postJson('/names/wallet', { handle: MIA_HANDLE, address: walletAddress })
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
const practiceLine = `${MONEY.practice.amount} ${MONEY.practice.currency} on ${MONEY.practice.cluster}`
console.log(
  verified
    ? `@${MIA_HANDLE} holds the wallet; requests: ${
        MONEY.real
          ? `${MONEY.real.amount} ${MONEY.real.currency} on mainnet, sent back; practice `
          : 'practice money only, '
      }${practiceLine}`
    : 'Requests use the older practice link',
)

// Refunds sign with her wallet key, which must be the key of the address she holds the name with. A
// key that does not fit stops her, through the watch like every other way out.
const refundSigner = refundRules
  ? await walletSigner(walletPkcs8).catch((error: unknown) => {
      console.log(`Mia's wallet key cannot sign: ${failureName(error)}`)
      return exitAfterWatch(1)
    })
  : undefined
if (refundSigner && refundSigner.address !== walletAddress) {
  console.log('MIA_WALLET_ADDRESS is not the address of MIA_WALLET_PKCS8')
  await exitAfterWatch(1)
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
 * Real-money requests per conversation today: no more than one sender may be refunded (money.ts).
 * Kept on the volume, so a restart does not forget them; opened whether real money is on or not, so
 * a file left from before still loses its past days.
 */
const quota = new RealMoneyQuota(refundRules?.senderDailyCount ?? 0, Date.now, {
  path: join(localDir, 'quota.jsonl'),
  secret: quotaSecret(Buffer.from(databaseKey, 'hex')),
})
// With real money on, her wallet is read every few minutes for /health: 'low' means time to top up.
if (refunder && MONEY.real) {
  const currency = MONEY.real.currency
  const watch = fundsWatch(() => refunder.funds('mainnet', currency))
  funds = watch
  void watch.refresh()
  setInterval(() => void watch.refresh(), FUNDS_EVERY_MS).unref()
}
/**
 * Requests Mia sent, by id, so a payment notice is checked against exactly what she asked for.
 * Kept on the volume: a payment made after a restart still finds its request, and its refund.
 */
const requests = new RequestBook(join(localDir, 'requests.jsonl'))

// Retention: a pass over her own database now and every 30 minutes, each given up after 10, and the
// request, refund and quota files trimmed on every tick (retention.ts). Counts only in the log.
const retention = keepRetention({
  store: client,
  log: console.log,
  onTick: () => {
    requests.prune()
    ledger.prune()
    quota.prune()
  },
})

type Conversation = NonNullable<Awaited<ReturnType<typeof client.conversations.getById>>>

const log = (conversationId: string, step: string, detail = '') =>
  console.log(`${new Date().toISOString()} · ${conversationId.slice(0, 8)}… · ${step}${detail ? ` · ${detail}` : ''}`)

/**
 * The language of Mia's latest greeting still in her database for this conversation; null when none
 * is left. It survives a restart, not the retention sweep: once a pass has taken it, any text starts
 * her script over (README.md).
 */
async function spokenIn(conversation: Conversation): Promise<ScriptLanguage | null> {
  const recent = await conversation.messages({ limit: 100, direction: 'descending' })
  for (const message of recent) {
    if (message.senderInboxId !== client.inboxId || message.content.kind !== 'text') continue
    const language = helloLanguage(String(message.content.value))
    if (language) return language
  }
  return null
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
  // She keeps the language of her greeting here; before any greeting, English (script.ts).
  const spoken = await spokenIn(conversation)
  const said = SCRIPTS[spoken ?? 'en']
  const paid = PAID_LINK.exec(text.trim())
  if (text.startsWith('lunko://paid/') && !paid) {
    await conversation.sendText(said.notToMe)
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
    await conversation.sendText(said[result === 'paid' ? 'thanks' : result])
    log(conversation.id, `payment ${result}`, `${Date.now() - startedAt} ms`)
    // Only real money goes back: practice money has no value (refund.ts holds it too).
    if (result !== 'paid' || !request || !found || !refunder || request.cluster !== 'mainnet-beta') return
    // The log names the outcome only: no address, amount or signature.
    const refundStartedAt = Date.now()
    const outcome = await refunder.refund({ found, request, signature })
    if (outcome.status === 'refunded') await conversation.sendText(said.refunded)
    return log(conversation.id, `refund ${outcome.status}`, outcome.reason ?? `${Date.now() - refundStartedAt} ms`)
  }
  // A card the person sent from the Lens takes the place of Mia's own card in the script.
  const sharedCard = SHARED_CARD.test(text.trim())
  // A greeting always starts the script again, so a person can run through it more than once. The
  // app's greeting names the person's money; any other start gets real money when she can take it.
  const wants = greeting(text)
  if (wants || !spoken) {
    // Never in the reader's own language: the app's greeting names it; without it, the language she
    // already writes in here, else English.
    const lines = SCRIPTS[writesFor(helloReader(text)) ?? spoken ?? 'en']
    await conversation.sendText(lines.hello)
    if (sharedCard) {
      await conversation.sendText(lines.card)
      log(conversation.id, 'greeted and answered the shared card')
    } else {
      await conversation.sendText(lines.asset)
      await conversation.sendText(ASSET_LINK)
      log(conversation.id, 'greeted and shared the asset')
    }
    await new Promise((resolve) => setTimeout(resolve, REQUEST_DELAY_MS))
    if (verified) {
      const { ask, reason } = await chooseMoney({
        config: MONEY,
        conversation: conversation.id,
        quota,
        room: refunder?.room ?? (async () => false),
        wants: wants ?? 'real',
      })
      const request = newRequest({
        amount: ask.amount,
        cluster: ask.cluster,
        currency: ask.currency,
        expiresAt: new Date(Date.now() + REQUEST_LIFETIME_MS).toISOString(),
        handle: MIA_HANDLE,
        recipient: walletAddress as string,
      })
      requests.add(request)
      await conversation.sendText(lines.request(ask))
      await conversation.sendText(requestLink(request, walletKey))
      return log(
        conversation.id,
        'sent a Verified Request',
        `${ask.currency} on ${ask.cluster}${reason ? ` · ${reason}` : ''}`,
      )
    }
    await conversation.sendText(lines.request({ amount: REQUEST_SOL, currency: 'SOL', kind: 'practice' }))
    await conversation.sendText(REQUEST_LINK)
    return log(conversation.id, 'asked for the practice payment')
  }
  if (sharedCard) {
    await conversation.sendText(said.card)
    return log(conversation.id, 'answered a shared card')
  }
  await conversation.sendText(said.offScript)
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
  // Mia reads neither reactions nor read receipts: they leave her database as they arrive (retention.ts).
  if (await retention.dropIfUnused(message)) return
  if (message.senderInboxId === client.inboxId || message.content.kind !== 'text') return
  const conversation = await client.conversations.getById(message.conversationId)
  if (!conversation) return
  const text = String(message.content.value)
  log(conversation.id, 'text received', `${text.length} chars`)
  // Answers run beside the stream, queued per conversation; one failure never stops Mia.
  const previous = busy.get(conversation.id) ?? Promise.resolve()
  const next = previous
    .then(() => answer(conversation, text))
    // Named by kind only, as retention.ts does: a message could quote what it failed on.
    .catch((error: unknown) => log(conversation.id, 'answer failed', failureName(error)))
    .finally(() => {
      if (busy.get(conversation.id) === next) busy.delete(conversation.id)
    })
  busy.set(conversation.id, next)
}

/** When the stream fails, answers under way get this long to finish before she stops: a refund confirms within 3 minutes. */
const FINISH_ANSWERS_MS = 200_000

// One message that fails is logged and skipped; the stream failing or ending stops her with exit
// code 1, so the platform starts her again (stream.ts).
let exitCode: 0 | 1 = 1
try {
  exitCode = await readMessages({
    open: () =>
      client.conversations.streamAllMessages({
        signal: abort.signal,
        consentStates: ['allowed', 'unknown'],
      }),
    handle,
    signal: abort.signal,
    log: console.log,
    streaming: (open) => {
      streaming = open
    },
    heldElsewhere: readerHeldElsewhere,
  })
} finally {
  streaming = false
  if (exitCode !== 0 && busy.size > 0) {
    console.log(`Waiting up to ${FINISH_ANSWERS_MS / 1000} s for answers under way in ${busy.size} conversations`)
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.allSettled(busy.values()),
      new Promise((resolve) => {
        timer = setTimeout(resolve, FINISH_ANSWERS_MS)
      }),
    ])
    clearTimeout(timer)
  }
  health?.close()
  // A client that fails to close must not stop her before the watch's round is over.
  await client.end().catch((error: unknown) => console.log(`Mia's client did not close: ${failureName(error)}`))
}
if (exitCode !== 0) await exitAfterWatch(exitCode)
