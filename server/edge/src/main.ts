import { createServer } from 'node:http'

import { createEdgeApp, VERSION } from './app.ts'
import { loadConfig } from './config.ts'

const config = loadConfig()
const app = createEdgeApp(config)

const server = createServer((req, res) => {
  void app.handle(req, res)
})
server.requestTimeout = 30_000
server.headersTimeout = 15_000

server.listen(config.port, config.host, () => {
  console.log(
    `lunko-edge ${VERSION} listening on http://${config.host}:${config.port} · market data: ${config.coingecko.plan}` +
      ` · messaging token key: ${app.tokens.kid}${config.xmtpTokens.devIssuance ? ' · DEV token route enabled' : ''}`,
  )
})

// Locally nothing calls `/cron/sweep`: while reservations are on, this Edge runs the sweep itself, at
// start and every minute. On Vercel the scheduler calls the route (scripts/build-vercel.mjs).
const SWEEP_EVERY_MS = 60_000
let sweeping = false
async function sweepNow() {
  if (sweeping) return
  sweeping = true
  try {
    await app.sweep()
  } catch (error) {
    console.log(`sweep failed ${error instanceof Error ? error.name : 'unknown'}`)
  } finally {
    sweeping = false
  }
}
if (config.reservations.enabled) {
  void sweepNow()
  setInterval(() => void sweepNow(), SWEEP_EVERY_MS).unref()
}

function shutdown(signal: string) {
  console.log(`lunko-edge: ${signal}, closing`)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 5_000).unref()
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
