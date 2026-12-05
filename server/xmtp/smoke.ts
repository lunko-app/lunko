// End-to-end check of the local messaging stack (compose.yaml and Lunko Edge):
//   1. the server publishes its configuration without a token and refuses every request
//      without a valid one: no token, a foreign key, an expired token, a wrong audience
//      or issuer, a missing scope;
//   2. two new clients, each with short-lived tokens from Edge, exchange a DM both ways
//      over live streams.
// The log is meant to be kept as evidence. It prints no keys and no tokens.

import { createPrivateKey, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

import { Client, fetchServerConfiguration, type Credential, type CredentialSource } from '@xmtp/node-sdk'

const BACKEND_URL = process.env.XMTP_BACKEND_URL ?? 'http://127.0.0.1:5050'
const EDGE_URL = process.env.EDGE_URL ?? 'http://127.0.0.1:8787'
const DELIVERY_TIMEOUT_MS = 20_000
const PROBE_METHOD = 'xmtp.backend.v1.QueryService/QueryNewest'

// gRPC status codes the authentication checks expect.
const PERMISSION_DENIED = 7
const UNAUTHENTICATED = 16

let passed = 0
let failed = 0
const runStarted = performance.now()
const ms = (value: number) => `${Math.round(value)} ms`
const short = (id: string) => `${id.slice(0, 8)}…`

function check(ok: boolean, label: string, detail = '') {
  if (ok) passed += 1
  else failed += 1
  console.log(`${ok ? '✔' : '✖'} ${label}${detail ? ` — ${detail}` : ''}`)
}

// ── Lunko Edge tokens ──────────────────────────────────────────────────────────

async function edgeToken(subject: string): Promise<{ token: string; expiresAt: string }> {
  const response = await fetch(`${EDGE_URL}/dev/xmtp-token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ subject }),
  })
  if (!response.ok) throw new Error(`Lunko Edge did not issue a token: HTTP ${response.status}`)
  return (await response.json()) as { token: string; expiresAt: string }
}

/** A fresh Edge token whenever the SDK asks for one. The subject is random, never a name. */
function edgeCredentials(subject: string, issued: { count: number }): CredentialSource {
  return {
    async credential(): Promise<Credential> {
      const { token, expiresAt } = await edgeToken(subject)
      issued.count += 1
      return { value: `Bearer ${token}`, expiresAtSeconds: BigInt(Math.floor(Date.parse(expiresAt) / 1000)) }
    },
  }
}

function decodePart(token: string, index: 0 | 1): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[index] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>
}

function signToken(key: KeyObject, header: Record<string, unknown>, claims: Record<string, unknown>): string {
  const encode = (part: Record<string, unknown>) => Buffer.from(JSON.stringify(part)).toString('base64url')
  const input = `${encode(header)}.${encode(claims)}`
  return `${input}.${sign(null, Buffer.from(input), key).toString('base64url')}`
}

// ── Raw gRPC-Web probe ─────────────────────────────────────────────────────────

/** Calls one server method over gRPC-Web with an empty request and returns the gRPC status. */
async function grpcStatus(token?: string): Promise<number> {
  const headers: Record<string, string> = { 'content-type': 'application/grpc-web+proto', 'x-grpc-web': '1' }
  if (token) headers.authorization = `Bearer ${token}`
  const response = await fetch(`${BACKEND_URL}/${PROBE_METHOD}`, { method: 'POST', headers, body: new Uint8Array(5) })
  const body = new Uint8Array(await response.arrayBuffer())
  const fromHeader = response.headers.get('grpc-status')
  if (fromHeader !== null) return Number(fromHeader)
  // Otherwise the status is in the trailer frame (flag 0x80) at the end of the body.
  for (let offset = 0; offset + 5 <= body.length;) {
    const length = new DataView(body.buffer, body.byteOffset + offset + 1, 4).getUint32(0)
    if ((body[offset] ?? 0) & 0x80) {
      const match = /grpc-status:\s*(\d+)/i.exec(
        new TextDecoder().decode(body.subarray(offset + 5, offset + 5 + length)),
      )
      if (match) return Number(match[1])
    }
    offset += 5 + length
  }
  throw new Error(`no gRPC status in the answer (HTTP ${response.status})`)
}

const admitted = (status: number) => status !== UNAUTHENTICATED && status !== PERMISSION_DENIED

async function checkAuthentication() {
  console.log('— Authentication')
  const config = await fetchServerConfiguration({ url: BACKEND_URL })
  check(
    config.auth.enabled,
    'configuration is published without a token and requires one',
    `identifier ${config.identifier}, backend ${config.serverVersion}, keys ${config.auth.keys
      .map((key) => `${key.kid} (${key.alg})`)
      .join(
        ', ',
      )}, audience ${config.auth.audiences.join(', ')}, issuer ${config.auth.issuers.join(', ')}, scope ${config.auth.requiredScopes.join(', ')}`,
  )

  const real = (await edgeToken(randomUUID())).token
  const header = decodePart(real, 0)
  const claims = decodePart(real, 1)
  const now = Math.floor(Date.now() / 1000)

  check((await grpcStatus()) === UNAUTHENTICATED, 'no token → UNAUTHENTICATED')
  const foreignKey = generateKeyPairSync('ed25519').privateKey
  check(
    (await grpcStatus(signToken(foreignKey, header, claims))) === UNAUTHENTICATED,
    'same claims signed by a foreign key → UNAUTHENTICATED',
  )

  const edgeEnvPath = join(import.meta.dirname, '.local', 'edge.env')
  if (existsSync(edgeEnvPath)) {
    // The development key from setup.ts: altered claims, correctly signed, isolate each claim check.
    const edgeKey = createPrivateKey(parseEnv(readFileSync(edgeEnvPath, 'utf8')).EDGE_JWT_PRIVATE_KEY ?? '')
    const resigned = (changes: Record<string, unknown>) =>
      grpcStatus(signToken(edgeKey, header, { ...claims, ...changes }))
    const control = await resigned({})
    check(admitted(control), 'unchanged claims re-signed with the Edge key → admitted', `status ${control}`)
    check((await resigned({ iat: now - 7200, exp: now - 3600 })) === UNAUTHENTICATED, 'expired token → UNAUTHENTICATED')
    check((await resigned({ aud: 'another-service' })) === UNAUTHENTICATED, 'wrong audience → UNAUTHENTICATED')
    check((await resigned({ iss: 'another-issuer' })) === UNAUTHENTICATED, 'wrong issuer → UNAUTHENTICATED')
    check((await resigned({ scope: undefined })) === PERMISSION_DENIED, 'no messaging scope → PERMISSION_DENIED')
  } else {
    console.log('  (claim checks skipped: no .local/edge.env, run npm run setup)')
  }

  const status = await grpcStatus(real)
  check(
    admitted(status),
    'Edge token → admitted',
    `status ${status}, lifetime ${Number(claims.exp) - Number(claims.iat)} s`,
  )
}

// ── Direct messages ────────────────────────────────────────────────────────────

async function newClient(label: string): Promise<Client> {
  const issued = { count: 0 }
  const started = performance.now()
  const client = await Client.create(await Client.generateKeys(), {
    backend: { url: BACKEND_URL, credentials: edgeCredentials(randomUUID(), issued) },
    storage: { location: 'inMemory' },
  })
  check(
    true,
    `${label}: new inbox ${short(client.inboxId)} registered`,
    `${ms(performance.now() - started)}, Edge tokens: ${issued.count}`,
  )
  return client
}

/** Live message stream of one client; `next(text)` resolves with the arrival time of that text. */
function listen(client: Client) {
  const abort = new AbortController()
  const stream = client.conversations.streamAllMessages({ signal: abort.signal })
  const waiters = new Map<string, (arrivedAt: number) => void>()
  void (async () => {
    try {
      for await (const message of stream) {
        if (message.content.kind === 'text') waiters.get(message.content.value)?.(performance.now())
      }
    } catch {
      // The stream ends when the check closes it.
    }
  })()
  return {
    ready: () => stream.ready(),
    next: (text: string) =>
      new Promise<number>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`not delivered within ${DELIVERY_TIMEOUT_MS} ms`)),
          DELIVERY_TIMEOUT_MS,
        )
        waiters.set(text, (arrivedAt) => {
          clearTimeout(timer)
          resolve(arrivedAt)
        })
      }),
    close: () => abort.abort(),
  }
}

async function checkDirectMessages() {
  console.log('— Direct messages')
  const a = await newClient('client A')
  const b = await newClient('client B')
  const inboxA = listen(a)
  const inboxB = listen(b)
  try {
    await Promise.all([inboxA.ready(), inboxB.ready()])

    const hello = `test message A→B ${randomUUID().slice(0, 8)}`
    const createdAt = performance.now()
    const dmA = await a.conversations.createDm(b.inboxId)
    const arrivalB = inboxB.next(hello)
    const sentAt = performance.now()
    await dmA.sendText(hello)
    check(
      true,
      'A → B delivered on the live stream',
      `DM created in ${ms(sentAt - createdAt)}, received ${ms((await arrivalB) - sentAt)} after send`,
    )

    const dmB = await b.conversations.getDmByInboxId(a.inboxId)
    check(dmB !== undefined, 'B sees the DM from A')
    if (!dmB) return
    const reply = `test reply B→A ${randomUUID().slice(0, 8)}`
    const arrivalA = inboxA.next(reply)
    const replyAt = performance.now()
    await dmB.sendText(reply)
    check(true, 'B → A delivered on the live stream', `received ${ms((await arrivalA) - replyAt)} after send`)

    const historyB = await dmB.messages()
    const texts = historyB.flatMap((message) => (message.content.kind === 'text' ? [message.content.value] : []))
    check(
      texts.includes(hello) && texts.includes(reply),
      'both messages are in B’s local history',
      `${texts.length} text messages`,
    )
    console.log(`  message markers for the database check: ${hello.slice(-8)} ${reply.slice(-8)}`)
  } finally {
    inboxA.close()
    inboxB.close()
    await Promise.all([a.end(), b.end()])
  }
}

console.log(`Messaging stack check · server ${BACKEND_URL} · Edge ${EDGE_URL} · ${new Date().toISOString()}`)
try {
  await checkAuthentication()
  await checkDirectMessages()
} catch (error) {
  check(false, 'check aborted', error instanceof Error ? error.message : String(error))
}
console.log(`${failed === 0 ? '✔' : '✖'} ${passed} passed, ${failed} failed in ${ms(performance.now() - runStarted)}`)
process.exit(failed === 0 ? 0 : 1)
