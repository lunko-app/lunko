// Starts the real Lunko Edge of server/edge on memory stores and a free local port, for the phone's
// contract test (edge-devices.contract.test.ts): the phone's own calls against the server's own routes.
// DEVICES comes from the environment (on unless set). Prints the port, then serves until it is killed.
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const root = new URL('../../../../server/edge/', import.meta.url)
const { createEdgeApp } = await import(new URL('src/app.ts', root).href)
const { loadConfig } = await import(new URL('src/config.ts', root).href)

const config = loadConfig({
  AUTH_CHALLENGE_SECRET: randomBytes(32).toString('base64url'),
  DEVICES: process.env.DEVICES ?? 'on',
  OPEN_WAVE: '3',
  RATE_LIMIT_PER_MINUTE: '1000000',
  RESERVATIONS: 'on',
  RPC_MAINNET_URL: 'https://mainnet.rpc.invalid/',
  SKR_HOLD_UNTIL: '2026-01-01T00:00:00Z',
})
const app = createEdgeApp(config, {
  fetchImpl: async () => {
    throw new Error('no provider in the contract test')
  },
  log: () => undefined,
})
const server = createServer((req, res) => void app.handle(req, res))
server.listen(0, '127.0.0.1', () => process.stdout.write(`${server.address().port}\n`))
