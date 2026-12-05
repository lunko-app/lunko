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

function shutdown(signal: string) {
  console.log(`lunko-edge: ${signal}, closing`)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 5_000).unref()
}
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
