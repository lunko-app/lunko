// Replays a day of the app's Solana RPC traffic (app version 1.0.3) through Lunko Edge and counts what
// reaches the RPC provider, by method. The provider is a fake chain in this process and the clock is
// virtual: nothing leaves the machine, and the day takes seconds.
//
//   node scripts/rpc-replay.ts                     this Edge, one instance
//   node scripts/rpc-replay.ts --instances 3       requests spread over three instances, each with its own memory
//   node scripts/rpc-replay.ts --restart-every 60  every instance starts again, empty, every 60 minutes
//   node scripts/rpc-replay.ts --edge <dir>        the `src` folder of another Edge build, to compare
//   node scripts/rpc-replay.ts --json              the counts as JSON
//
// Every request the replay sends is one the app sends: the same method, the same params, at the pace
// its code sets. DAY says what each person does; each flow below names the app code it follows. Not
// played: swaps, practice money on devnet and the address checks before a swap.

import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values: options } = parseArgs({
  options: {
    edge: { type: 'string' },
    instances: { type: 'string', default: '1' },
    'restart-every': { type: 'string' },
    json: { type: 'boolean', default: false },
  },
})
const INSTANCES = Math.max(1, Number(options.instances))
const RESTART_EVERY_MS = options['restart-every'] ? Number(options['restart-every']) * 60_000 : null

/** The day, per person. Six pairs in a ring of chats: each person pays the next one and the previous one asks. */
const DAY = {
  people: 12,
  /** Cold starts of the app a day: its data layer lives in memory, so each starts empty. */
  runsPerPerson: 6,
  runMinutes: 8,
  /** Each chat's payments before the day, and each wallet's other operations (one of them failed). */
  pastPaymentsPerChat: 6,
  otherPastOperations: 6,
  /** Payments sent in the chat with the next person, in the second and fifth runs. */
  paymentRuns: [1, 4],
  /** A Verified Request from the previous person, paid in the third run. */
  requestRun: 2,
  /** People who pay one of Mia's Verified Requests, in the fourth run. */
  miaPayers: [0, 4, 8],
  /** Payments a chat shows when it opens. */
  receiptsOnScreen: 5,
  /** Messages with Solana addresses a chat shows when it opens. */
  addressMessagesOnScreen: 2,
  /** How long the person reads and approves in the wallet. */
  walletReviewMs: 12_000,
  /** When the recipient's app runs, they open the chat this long after the payment's message arrives. */
  openIncomingAfterMs: 20_000,
}

// --- Edge under test ---------------------------------------------------------------------------------

const edgeSrc = resolve(options.edge ?? fileURLToPath(new URL('../src/', import.meta.url)))
const load = (file: string) => import(pathToFileURL(join(edgeSrc, file)).href)
const { createEdgeApp, VERSION } = await load('app.ts')
const { loadConfig } = await load('config.ts')
const { MemoryNameStore } = await load('names.ts')

// --- Virtual time --------------------------------------------------------------------------------------

/** 07:00 in Kyiv. */
const DAY_START = Date.parse('2026-12-14T05:00:00.000Z')
let clock = DAY_START
const now = () => clock

interface Task {
  at: number
  run: () => Promise<void>
}
/** Sorted by time; tasks at one time run together, in the order they were added. */
const tasks: Task[] = []

function at(time: number, run: () => Promise<void>): void {
  let low = 0
  let high = tasks.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((tasks[middle] as Task).at <= time) low = middle + 1
    else high = middle
  }
  tasks.splice(low, 0, { at: time, run })
}

/** A fixed sequence of numbers in [0, 1), the same on every run. */
function sequence(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}
const random = sequence(20_261_213)

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const base58 = (length: number) =>
  Array.from({ length }, () => BASE58[Math.floor(random() * BASE58.length)] as string).join('')
const newAddress = () => base58(44)
const newSignature = () => base58(88)

// --- The fake chain ------------------------------------------------------------------------------------

const PROVIDER = 'https://rpc.provider.invalid/'
const PUBLIC_ENDPOINT = 'https://api.mainnet-beta.solana.com'
const SLOT_MS = 400
const FIRST_SLOT = 385_000_000
const slotAt = (time: number) => FIRST_SLOT + Math.floor((time - DAY_START) / SLOT_MS)
/** A transaction shows under `confirmed` this long after the wallet sent it, and under `finalized` this long. */
const CONFIRMED_AFTER_MS = 1_500
const FINALIZED_AFTER_MS = 13_000
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

interface ChainTx {
  signature: string
  sentAt: number
  accounts: string[]
  failed: boolean
}
const chainTxs = new Map<string, ChainTx>()
const byAccount = new Map<string, ChainTx[]>()

function land(accounts: string[], sentAt: number, failed = false): string {
  const tx: ChainTx = { signature: newSignature(), sentAt, accounts, failed }
  chainTxs.set(tx.signature, tx)
  for (const account of accounts) byAccount.set(account, [...(byAccount.get(account) ?? []), tx])
  return tx.signature
}

const shows = (tx: ChainTx, commitment: unknown) =>
  clock >=
  tx.sentAt + (commitment === 'confirmed' || commitment === 'processed' ? CONFIRMED_AFTER_MS : FINALIZED_AFTER_MS)

/** A parsed SOL transfer the size of a real one (about 2.5 KB). */
function transactionJson(tx: ChainTx): unknown {
  const keys = [...tx.accounts, '11111111111111111111111111111111', 'ComputeBudget111111111111111111111111111111']
  return {
    blockTime: Math.floor(tx.sentAt / 1000),
    meta: {
      computeUnitsConsumed: 450,
      err: tx.failed ? { InstructionError: [0, { Custom: 1 }] } : null,
      fee: 5000,
      innerInstructions: [],
      logMessages: [
        'Program ComputeBudget111111111111111111111111111111 invoke [1]',
        'Program ComputeBudget111111111111111111111111111111 success',
        'Program 11111111111111111111111111111111 invoke [1]',
        'Program 11111111111111111111111111111111 success',
      ],
      postBalances: keys.map((_, index) => 2_000_000_000 - index * 1000),
      postTokenBalances: [],
      preBalances: keys.map((_, index) => 2_100_000_000 - index * 1000),
      preTokenBalances: [],
      rewards: [],
      status: tx.failed ? { Err: { InstructionError: [0, { Custom: 1 }] } } : { Ok: null },
    },
    slot: slotAt(tx.sentAt) + 2,
    transaction: {
      message: {
        accountKeys: keys.map((pubkey, index) => ({
          pubkey,
          signer: index === 0,
          source: 'transaction',
          writable: index < tx.accounts.length,
        })),
        instructions: [
          { parsed: { info: { microLamports: 50_000 }, type: 'setComputeUnitPrice' }, program: 'compute-budget' },
          {
            parsed: {
              info: { destination: tx.accounts[1], lamports: 10_000_000, source: tx.accounts[0] },
              type: 'transfer',
            },
            program: 'system',
            programId: '11111111111111111111111111111111',
            stackHeight: null,
          },
        ],
        recentBlockhash: base58(44),
      },
      signatures: [tx.signature],
    },
    version: 0,
  }
}

const accountJson = (address: string) => ({
  data: {
    parsed: {
      info: { decimals: 6, isInitialized: true, mintAuthority: address, supply: '1000000000000' },
      type: 'mint',
    },
    program: 'spl-token',
    space: 82,
  },
  executable: false,
  lamports: 1_461_600,
  owner: TOKEN_PROGRAM,
  rentEpoch: 18446744073709551615n,
  space: 82,
})

function tokenAccount(owner: string, program: string) {
  return {
    account: {
      data: {
        parsed: {
          info: {
            isNative: false,
            mint: base58(44),
            owner,
            state: 'initialized',
            tokenAmount: { amount: '2500000', decimals: 6, uiAmount: 2.5, uiAmountString: '2.5' },
          },
          type: 'account',
        },
        program: program === TOKEN_PROGRAM ? 'spl-token' : 'spl-token-2022',
        space: 165,
      },
      executable: false,
      lamports: 2_039_280,
      owner: program,
      rentEpoch: 18446744073709551615n,
      space: 165,
    },
    pubkey: base58(44),
  }
}

function answer(method: string, params: unknown[]): unknown {
  const [first, settings] = params as [unknown, Record<string, unknown> | undefined]
  const context = { apiVersion: '2.2.0', slot: slotAt(clock) }
  const height = slotAt(clock) - 20_000_000
  switch (method) {
    case 'getTransaction': {
      const tx = chainTxs.get(String(first))
      return tx && shows(tx, settings?.commitment) ? transactionJson(tx) : null
    }
    case 'getSignaturesForAddress': {
      const limit = Number(settings?.limit ?? 1000)
      const list = (byAccount.get(String(first)) ?? []).filter((tx) => shows(tx, settings?.commitment))
      return list
        .slice(-limit)
        .reverse()
        .map((tx) => ({
          blockTime: Math.floor(tx.sentAt / 1000),
          confirmationStatus: clock >= tx.sentAt + FINALIZED_AFTER_MS ? 'finalized' : 'confirmed',
          err: tx.failed ? { InstructionError: [0, { Custom: 1 }] } : null,
          memo: null,
          signature: tx.signature,
          slot: slotAt(tx.sentAt) + 2,
        }))
    }
    case 'getSlot':
      return (first as { commitment?: unknown } | undefined)?.commitment === 'finalized'
        ? slotAt(clock) - 32
        : slotAt(clock)
    case 'getBlockHeight':
      return height
    case 'getLatestBlockhash':
      return { context, value: { blockhash: base58(44), lastValidBlockHeight: height + 150 } }
    case 'getBalance':
      return { context, value: 2_500_000_000 }
    case 'getFeeForMessage':
      return { context, value: 5000 }
    case 'getTokenAccountsByOwner':
      return {
        context,
        value: [tokenAccount(String(first), String((params[1] as { programId?: unknown })?.programId))],
      }
    case 'getMultipleAccounts':
      return { context, value: (first as string[]).map((address) => accountJson(address)) }
    case 'simulateTransaction':
      return {
        context,
        value: {
          accounts: null,
          err: null,
          logs: ['Program 11111111111111111111111111111111 success'],
          unitsConsumed: 450,
        },
      }
    default:
      return null
  }
}

/** Items the endpoints were asked for, by method: each is one credit at the provider. */
const providerItems = new Map<string, number>()
let providerCalls = 0
const publicItems = new Map<string, number>()

const bump = (counts: Map<string, number>, key: string, by = 1) => counts.set(key, (counts.get(key) ?? 0) + by)

const bigintAsNumber = (_key: string, value: unknown) => (typeof value === 'bigint' ? `\u0000${value}` : value)
const jsonWithBigints = (value: unknown) => JSON.stringify(value, bigintAsNumber).replace(/"\u0000(\d+)"/g, '$1')

const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  const body = JSON.parse(String(init?.body)) as
    { id?: unknown; method: string; params?: unknown[] } | { id?: unknown; method: string; params?: unknown[] }[]
  const items = Array.isArray(body) ? body : [body]
  const counts = url === PUBLIC_ENDPOINT ? publicItems : providerItems
  if (url !== PUBLIC_ENDPOINT) providerCalls += 1
  for (const item of items) bump(counts, item.method)
  const answers = items.map((item) => ({
    id: item.id ?? null,
    jsonrpc: '2.0',
    result: answer(item.method, item.params ?? []),
  }))
  return new Response(jsonWithBigints(Array.isArray(body) ? answers : answers[0]), {
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

// --- Edge instances ------------------------------------------------------------------------------------

interface Instance {
  // The app of whichever Edge build is under test.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  app: any
  server: Server
  base: string
}
let instances: Instance[] = []
/** What the instances that are gone counted (only builds that report it). */
const retired = { hits: 0, shared: 0 }
let peakBytes = 0

async function startInstance(): Promise<Instance> {
  const config = loadConfig({ RATE_LIMIT_PER_MINUTE: '1000000', RPC_MAINNET_URL: PROVIDER, TRUST_PROXY: '1' })
  const app = createEdgeApp(config, {
    fetchImpl: fakeFetch,
    log: () => undefined,
    names: new MemoryNameStore(now),
    now,
  })
  const server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { app, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server }
}

function memoryOf(instance: Instance) {
  return instance.app.rpc.report?.().cache as
    { entries: number; bytes: number; hits: number; shared: number } | undefined
}

async function stopInstances(): Promise<void> {
  for (const instance of instances) {
    const cache = memoryOf(instance)
    if (cache) {
      retired.hits += cache.hits
      retired.shared += cache.shared
    }
    await new Promise<void>((done) => instance.server.close(() => done()))
  }
  instances = []
}

let nextRestart = RESTART_EVERY_MS === null ? Number.POSITIVE_INFINITY : DAY_START + RESTART_EVERY_MS
async function restartIfDue(): Promise<void> {
  if (clock < nextRestart) return
  await stopInstances()
  instances = await Promise.all(Array.from({ length: INSTANCES }, () => startInstance()))
  while (nextRestart <= clock) nextRestart += RESTART_EVERY_MS as number
}

// --- The app (1.0.3) -----------------------------------------------------------------------------------

/** What the app sent, by method: without Edge's memory, each is one credit. */
const appSent = new Map<string, number>()
/** Requests that repeat one sent by any phone less than 3 s before: what a 3-second memory could answer. */
const repeatsWithin3s = new Map<string, number>()
const lastSent = new Map<string, number>()
let requestId = 0

/** The options every receipt and every Activity row reads a payment with (chain-transfer.ts, use-operation-summary.ts). */
const PAYMENT_READ = { commitment: 'confirmed', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }

/** receipt-polling.ts: the pause before the next look at a payment not shown yet, or false after 90 s. */
function receiptPause(waitedMs: number): number | false {
  if (waitedMs >= 90_000) return false
  const pause = Math.min(15_000, Math.max(2_000, Math.round(waitedMs / 2)))
  return Math.min(pause, 90_000 - waitedMs)
}

class Phone {
  readonly wallet = newAddress()
  readonly chats: Chat[] = []
  running = false
  private readonly ip: string
  private queries = new Map<string, { readAt: number; value?: unknown; pending?: Promise<unknown> }>()
  /** Receipts read in this run of the app (staleTime Infinity in use-receipt-query.ts). */
  private receipts = new Set<string>()

  constructor(index: number) {
    this.ip = `198.51.100.${index + 1}`
  }

  /** A cold start: the data layer starts empty. */
  start(): void {
    this.queries = new Map()
    this.receipts = new Set()
    this.running = true
  }

  async rpc(method: string, params: unknown[]): Promise<unknown> {
    return sendRpc(this.ip, method, params)
  }

  /** A query of the data layer: fresh for `staleMs` after its read, one read while it is on its way. */
  async query(key: string, staleMs: number, read: () => Promise<unknown>): Promise<unknown> {
    const known = this.queries.get(key)
    if (known?.pending) return known.pending
    if (known && clock - known.readAt < staleMs) return known.value
    const pending = read()
    this.queries.set(key, { pending, readAt: clock })
    const value = await pending
    this.queries.set(key, { readAt: clock, value })
    return value
  }

  /** use-receipt-query.ts: read once; while the network does not show it, again with growing pauses for 90 s. */
  async showReceipt(signature: string): Promise<void> {
    if (this.receipts.has(signature)) return
    this.receipts.add(signature)
    const since = clock
    const look = async (): Promise<void> => {
      if (!this.running) return
      const found = (await this.rpc('getTransaction', [signature, PAYMENT_READ])) !== null
      if (found) return
      const pause = receiptPause(clock - since)
      if (pause !== false) at(clock + pause, look)
    }
    await look()
  }

  /** use-get-balance.ts and wallet-tokens.ts: read each time the Money tab opens. */
  async openMoney(): Promise<void> {
    await Promise.all([
      this.query('balance', 0, () => this.rpc('getBalance', [this.wallet, { commitment: 'confirmed' }])),
      ...[TOKEN_PROGRAM, TOKEN_2022_PROGRAM].map((programId) =>
        this.query(`tokens:${programId}`, 0, () =>
          this.rpc('getTokenAccountsByOwner', [
            this.wallet,
            { programId },
            { commitment: 'confirmed', encoding: 'jsonParsed' },
          ]),
        ),
      ),
    ])
  }

  /** wallet-feature-activity.tsx: the last 25 operations, each row read once a run unless it failed. */
  async openActivity(): Promise<void> {
    const rows = (await this.query('signatures', 0, () =>
      this.rpc('getSignaturesForAddress', [this.wallet, { commitment: 'confirmed', limit: 25 }]),
    )) as { err: unknown; signature: string }[]
    await Promise.all(
      rows
        .filter((row) => !row.err)
        .map((row) =>
          this.query(`summary:${row.signature}`, Number.POSITIVE_INFINITY, () =>
            this.rpc('getTransaction', [row.signature, PAYMENT_READ]),
          ),
        ),
    )
  }

  /** chat-ui-conversation.tsx: the receipts on screen, and Lens on the addresses in messages (classify-addresses.ts). */
  async openChat(chat: Chat): Promise<void> {
    await Promise.all([
      ...chat.payments.slice(-DAY.receiptsOnScreen).map((signature) => this.showReceipt(signature)),
      ...chat.addressMessages
        .slice(-DAY.addressMessagesOnScreen)
        .map((addresses) =>
          this.query(`lens:${addresses.join()}`, 5 * 60_000, () =>
            this.rpc('getMultipleAccounts', [addresses, { commitment: 'confirmed', encoding: 'jsonParsed' }]),
          ),
        ),
    ])
  }
}

interface Chat {
  members: Phone[]
  payments: string[]
  addressMessages: string[][]
}

async function sendRpc(ip: string, method: string, params: unknown[]): Promise<unknown> {
  bump(appSent, method)
  const key = `${method} ${JSON.stringify(params)}`
  const last = lastSent.get(key)
  if (last !== undefined && clock - last < 3_000) bump(repeatsWithin3s, method)
  lastSent.set(key, clock)
  const instance = instances[Math.floor(random() * instances.length)] as Instance
  const response = await fetch(`${instance.base}/rpc/mainnet`, {
    body: JSON.stringify({ id: String((requestId += 1)), jsonrpc: '2.0', method, params }),
    headers: { 'content-type': 'application/json', 'x-real-ip': ip },
    method: 'POST',
  })
  const body = (await response.json()) as { result?: unknown; error?: unknown }
  if (response.status !== 200 || body.error !== undefined) throw new Error(`${method} answered ${response.status}`)
  return body.result
}

/** execute-wallet-sign-and-send-transaction.tsx: a payment sent in a chat; both receipts read it from the chain. */
async function sendPayment(from: Phone, chat: Chat): Promise<void> {
  const to = chat.members.find((member) => member !== from) as Phone
  await from.rpc('getLatestBlockhash', [{ commitment: 'confirmed' }])
  await from.rpc('getBalance', [from.wallet, { commitment: 'confirmed' }])
  const walletBack = clock + DAY.walletReviewMs
  const signature = land([from.wallet, to.wallet], walletBack - 500)
  at(walletBack + 300, async () => {
    chat.payments.push(signature)
    await from.showReceipt(signature)
  })
  arrives(to, chat, walletBack + 3_000)
}

/** pay-ui-verified-request.tsx and execute-payment.ts: the quote, then the payment, watched by its reference. */
async function payRequest(payer: Phone, recipient: string, chat: Chat | null, mia: boolean): Promise<void> {
  const quote = async () => {
    await payer.rpc('getLatestBlockhash', [{ commitment: 'confirmed' }])
    await payer.rpc('getFeeForMessage', [base58(300), { commitment: 'confirmed' }])
    await payer.rpc('getBalance', [payer.wallet, { commitment: 'confirmed' }])
  }
  await quote()
  await payer.rpc('simulateTransaction', [
    base58(400),
    { commitment: 'confirmed', encoding: 'base64', replaceRecentBlockhash: true, sigVerify: false },
  ])
  // Twenty seconds later the person taps Pay.
  const reference = newAddress()
  at(clock + 20_000, async () => {
    await quote()
    const walletBack = clock + DAY.walletReviewMs
    const signature = land([payer.wallet, recipient, reference], walletBack - 500)
    // While the wallet is in front, the app looks for the payment by its reference every 3 s.
    for (let look = clock + 3_000; look < walletBack; look += 3_000) {
      at(look, async () => {
        const found = (await payer.rpc('getSignaturesForAddress', [
          reference,
          { commitment: 'confirmed', limit: 10 },
        ])) as { err: unknown; signature: string }[]
        for (const row of found) if (!row.err) await payer.rpc('getTransaction', [row.signature, PAYMENT_READ])
      })
    }
    at(walletBack + 300, async () => {
      chat?.payments.push(signature)
      await payer.showReceipt(signature)
    })
    if (mia) at(walletBack + 2_000, () => miaChecks(signature, walletBack + 2_000))
    else if (chat) arrives(chat.members.find((member) => member !== payer) as Phone, chat, walletBack + 3_000)
  })
}

/** Mia (server/xmtp/mia.ts): every 2 s for up to 40 s, until the payment shows. */
async function miaChecks(signature: string, since: number): Promise<void> {
  const found = await sendRpc('203.0.113.9', 'getTransaction', [
    signature,
    { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 1 },
  ])
  if (found === null && clock + 2_000 < since + 40_000) at(clock + 2_000, () => miaChecks(signature, since))
}

/** The payment's message reaches the other side: if its app runs, they open the chat soon after. */
function arrives(to: Phone, chat: Chat, time: number): void {
  at(time + DAY.openIncomingAfterMs, async () => {
    if (to.running) await to.openChat(chat)
  })
}

// --- The day -------------------------------------------------------------------------------------------

const phones = Array.from({ length: DAY.people }, (_, index) => new Phone(index))
const chats: Chat[] = phones.map((phone, index) => {
  const next = phones[(index + 1) % phones.length] as Phone
  const chat: Chat = { addressMessages: [], members: [phone, next], payments: [] }
  phone.chats.push(chat)
  next.chats.push(chat)
  return chat
})
const MIA_WALLET = newAddress()

// The history before the day: finalized long ago.
for (const chat of chats) {
  for (let index = 0; index < DAY.pastPaymentsPerChat; index += 1) {
    const [a, b] = chat.members as [Phone, Phone]
    const [from, to] = index % 2 === 0 ? [a, b] : [b, a]
    chat.payments.push(land([from.wallet, to.wallet], DAY_START - (index + 1) * 7_200_000))
  }
  chat.addressMessages.push([newAddress(), newAddress()], [newAddress()])
}
for (const phone of phones) {
  for (let index = 0; index < DAY.otherPastOperations; index += 1) {
    land([phone.wallet, newAddress()], DAY_START - (index + 1) * 5_400_000 - 600_000, index === 0)
  }
}

const RUN_MS = DAY.runMinutes * 60_000
const WAKING_MS = 16 * 3_600_000
phones.forEach((phone, person) => {
  const [toNext, fromPrevious] = phone.chats as [Chat, Chat]
  for (let run = 0; run < DAY.runsPerPerson; run += 1) {
    const start = DAY_START + Math.floor(((run + random()) * WAKING_MS) / DAY.runsPerPerson)
    at(start, async () => {
      phone.start()
      await phone.openMoney()
    })
    at(start + 60_000, () => phone.openChat(toNext))
    if (DAY.paymentRuns.includes(run)) at(start + 90_000, () => sendPayment(phone, toNext))
    at(start + 180_000, () => phone.openChat(fromPrevious))
    if (run === DAY.requestRun) {
      const asker = fromPrevious.members.find((member) => member !== phone) as Phone
      at(start + 190_000, () => payRequest(phone, asker.wallet, fromPrevious, false))
    }
    if (run === 3 && DAY.miaPayers.includes(person))
      at(start + 240_000, () => payRequest(phone, MIA_WALLET, null, true))
    if (run % 2 === 1) at(start + 300_000, () => phone.openActivity())
    at(start + 420_000, () => phone.openMoney())
    at(start + RUN_MS, async () => {
      phone.running = false
    })
  }
})

// --- Play ----------------------------------------------------------------------------------------------

instances = await Promise.all(Array.from({ length: INSTANCES }, () => startInstance()))
while (tasks.length > 0) {
  const time = (tasks[0] as Task).at
  const due: Task[] = []
  while (tasks.length > 0 && (tasks[0] as Task).at === time) due.push(tasks.shift() as Task)
  clock = Math.max(clock, time)
  await restartIfDue()
  await Promise.all(due.map((task) => task.run()))
  // Work the instances started in the background (reading the finalized slot), before time moves on.
  await Promise.all(instances.map((instance) => instance.app.rpc.settled?.()))
  for (const instance of instances) peakBytes = Math.max(peakBytes, memoryOf(instance)?.bytes ?? 0)
}
const live = instances.map(memoryOf)
const memory = live.every((cache) => cache !== undefined)
  ? {
      hits: retired.hits + live.reduce((sum, cache) => sum + (cache?.hits ?? 0), 0),
      shared: retired.shared + live.reduce((sum, cache) => sum + (cache?.shared ?? 0), 0),
      entriesAtEnd: live.reduce((sum, cache) => sum + (cache?.entries ?? 0), 0),
      peakBytesPerInstance: peakBytes,
    }
  : null
await stopInstances()

// --- Report --------------------------------------------------------------------------------------------

const methods = [...new Set([...appSent.keys(), ...providerItems.keys()])].sort(
  (a, b) => (appSent.get(b) ?? 0) - (appSent.get(a) ?? 0) || a.localeCompare(b),
)
const total = (counts: Map<string, number>) => [...counts.values()].reduce((sum, value) => sum + value, 0)
const rows = methods.map((method) => ({
  method,
  appRequests: appSent.get(method) ?? 0,
  providerItems: providerItems.get(method) ?? 0,
  publicItems: publicItems.get(method) ?? 0,
  repeatsWithin3s: repeatsWithin3s.get(method) ?? 0,
}))
const result = {
  edge: VERSION,
  instances: INSTANCES,
  restartEveryMinutes: RESTART_EVERY_MS === null ? null : RESTART_EVERY_MS / 60_000,
  day: DAY,
  appRequests: total(appSent),
  providerItems: total(providerItems),
  providerCalls,
  publicItems: total(publicItems),
  memory,
  byMethod: rows,
}

if (options.json) {
  console.log(JSON.stringify(result, null, 2))
} else {
  const cut = (before: number, after: number) => (before === 0 ? '—' : `${Math.round((1 - after / before) * 100)} %`)
  console.log(
    `Edge ${VERSION} · ${INSTANCES} instance(s)` +
      (RESTART_EVERY_MS === null ? '' : ` · each starts again every ${RESTART_EVERY_MS / 60_000} min`) +
      ` · ${DAY.people} people, a day`,
  )
  console.log('')
  console.log('method                     app sent   provider   cut    same request < 3 s before')
  for (const row of rows) {
    console.log(
      `${row.method.padEnd(26)} ${String(row.appRequests).padStart(8)} ${String(row.providerItems).padStart(10)}   ${cut(row.appRequests, row.providerItems).padStart(5)}  ${String(row.repeatsWithin3s).padStart(6)}`,
    )
  }
  console.log(
    `${'all'.padEnd(26)} ${String(result.appRequests).padStart(8)} ${String(result.providerItems).padStart(10)}   ${cut(result.appRequests, result.providerItems).padStart(5)}`,
  )
  console.log('')
  console.log(`provider calls: ${providerCalls} · public endpoint items: ${result.publicItems}`)
  if (memory) {
    console.log(
      `memory: ${memory.hits} answers from memory, ${memory.shared} joined a call on its way, ` +
        `${memory.entriesAtEnd} kept at the end, peak ${Math.round(memory.peakBytesPerInstance / 1024)} KiB per instance`,
    )
  }
}
