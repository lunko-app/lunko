import { type ChildProcess, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import { join } from 'node:path'

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'

import { addressOf } from '@/features/account/util/recovery-keys'

// For the contract tests of the account's calls: the real Lunko Edge of server/edge as its own Node process on
// memory stores (edge-devices.edge-server.mjs), a fetch that reaches it, and messaging identities that sign as
// the library does. Only tests import this file.

// React Native's test setup puts its own fetch in place; the phone's calls must reach a real server here.
export function nodeFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal } = {},
) {
  return new Promise((resolve, reject) => {
    const outgoing = request(url, { headers: init.headers, method: init.method ?? 'GET' }, (incoming) => {
      const chunks: Buffer[] = []
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
      incoming.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({
          headers: {
            get: (name: string) => {
              const value = incoming.headers[name.toLowerCase()]
              return Array.isArray(value) ? value.join(', ') : (value ?? null)
            },
          },
          json: async () => JSON.parse(text) as unknown,
          status: incoming.statusCode,
        })
      })
    })
    outgoing.on('error', reject)
    init.signal?.addEventListener('abort', () => outgoing.destroy(new Error('aborted')))
    if (init.body !== undefined) outgoing.write(init.body)
    outgoing.end()
  })
}

export async function startEdge(devices: 'on' | 'off'): Promise<{ url: string; stop: () => void }> {
  const child: ChildProcess = spawn(process.execPath, [join(__dirname, 'edge-devices.edge-server.mjs')], {
    env: { ...process.env, DEVICES: devices },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const port = await new Promise<string>((resolve, reject) => {
    child.stdout!.once('data', (chunk: Buffer) => resolve(chunk.toString().trim()))
    child.once('exit', (code) => reject(new Error(`Edge stopped (${code})`)))
  })
  return { stop: () => child.kill(), url: `http://127.0.0.1:${port}` }
}

/** EIP-191 over `text` with a secp256k1 key: r‖s‖v, as the messaging library signs. */
export function personalSign(privateKey: Uint8Array, text: string): Uint8Array {
  const message = new TextEncoder().encode(text)
  const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${message.length}`)
  const recovered = secp256k1.sign(keccak_256(new Uint8Array([...prefix, ...message])), privateKey, {
    format: 'recovered',
    prehash: false,
  })
  return new Uint8Array([...recovered.slice(1), 27 + recovered[0]!])
}

/** The inbox an identity makes as its first identity: Edge's own rule. */
export const inboxIdOf = (address: string) => createHash('sha256').update(`${address.toLowerCase()}0`).digest('hex')

/** A messaging identity: its address, the inbox it would make, and its EIP-191 signer. */
export function identity() {
  const privateKey = secp256k1.utils.randomSecretKey()
  const address = addressOf(privateKey)
  return {
    address,
    inboxId: inboxIdOf(address),
    privateKey,
    sign: async (text: string) => personalSign(privateKey, text),
  }
}
