// Points the Telegram bot at Lunko Edge (src/telegram.ts, setupTelegramBot): the webhook with its
// secret and the /stop command. The descriptions published in BotFather stay as they are; it only
// checks that each says a conversation with the bot is one with the LUNKO server. With --profile it
// replaces them with ours instead. The operator runs it once the token and webhook secret are set:
//
//   npm run telegram:setup -- https://<edge host>/telegram/webhook              (reads .env)
//   npm run telegram:setup -- https://<edge host>/telegram/webhook --profile    (also sets our descriptions)
//
// It prints method names and outcomes only: never the token, the secret or the descriptions.

import { loadConfig } from '../src/config.ts'
import { setupTelegramBot } from '../src/telegram.ts'

const args = process.argv.slice(2)
const webhookUrl = args.find((arg) => !arg.startsWith('--')) ?? ''
const unknown = args.filter((arg) => arg.startsWith('--') && arg !== '--profile')
if (!webhookUrl || unknown.length > 0) {
  console.error('usage: npm run telegram:setup -- https://<edge host>/telegram/webhook [--profile]')
  process.exit(2)
}
const config = loadConfig()
const { steps, usernameMatches } = await setupTelegramBot(config.telegram, webhookUrl, {
  profile: args.includes('--profile') ? 'set' : 'check',
})
for (const step of steps)
  console.log(`${step.ok ? 'ok    ' : 'failed'} ${step.method}${step.note ? ` · ${step.note}` : ''}`)
console.log(
  usernameMatches ? `ok     bot is @${config.telegram.username}` : `failed bot is not @${config.telegram.username}`,
)
// exitCode, not exit(): on Windows, exiting while fetch closes its sockets can crash Node itself.
process.exitCode = steps.every((step) => step.ok) && usernameMatches ? 0 : 1
