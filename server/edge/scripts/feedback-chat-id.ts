// Finds the operator's chat with the feedback bot, the value of TELEGRAM_FEEDBACK_CHAT_ID (README "Feedback").
// The operator presses Start in the bot first. The token comes from TELEGRAM_FEEDBACK_BOT_TOKEN or is typed
// here without being shown; it is never printed, logged or written anywhere. The script prints only the
// bot's @username and the id of each private chat that wrote to it, never a name or a message.
//   npm run feedback:chat-id

import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'

const TOKEN = /^\d{5,16}:[A-Za-z0-9_-]{30,64}$/

/** Reads a line from the terminal without echoing it. */
async function askHidden(question: string): Promise<string> {
  process.stdout.write(question)
  const silent = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const reader = createInterface({ input: process.stdin, output: silent, terminal: true })
  const answer = await new Promise<string>((resolve) => reader.question('', resolve))
  reader.close()
  process.stdout.write('\n')
  return answer.trim()
}

async function call(token: string, method: string, body: Record<string, unknown> = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
  })
  const answer = (await response.json().catch(() => null)) as { ok?: boolean; result?: unknown } | null
  return { answer, status: response.status }
}

const token = process.env.TELEGRAM_FEEDBACK_BOT_TOKEN?.trim() || (await askHidden('Feedback bot token (not shown): '))
if (!TOKEN.test(token)) {
  console.error('This is not a token BotFather gives (digits, a colon, then letters). Nothing was sent.')
  process.exit(1)
}

const me = await call(token, 'getMe')
if (me.status === 401 || me.status === 404 || me.answer?.ok !== true) {
  console.error('Telegram did not accept this token. Check it in BotFather (/mybots → the bot → API Token).')
  process.exit(1)
}
console.log(`Bot: @${(me.answer.result as { username?: string }).username ?? '?'}`)

const updates = await call(token, 'getUpdates', { allowed_updates: ['message'], timeout: 0 })
if (updates.status === 409) {
  console.error(
    'This bot has a webhook (the name bot), so its messages cannot be read here. Your Telegram user id is the chat id.',
  )
  process.exit(1)
}
if (updates.answer?.ok !== true || !Array.isArray(updates.answer.result)) {
  console.error('Telegram did not answer. Try again in a minute.')
  process.exit(1)
}
const chats = new Set<number>()
for (const update of updates.answer.result as { message?: { chat?: { id?: unknown; type?: unknown } } }[]) {
  const chat = update.message?.chat
  if (chat?.type === 'private' && typeof chat.id === 'number') chats.add(chat.id)
}
if (chats.size === 0) {
  console.log('No message yet: open the bot in Telegram, press Start, then run this again.')
} else if (chats.size === 1) {
  console.log(`TELEGRAM_FEEDBACK_CHAT_ID = ${[...chats][0]}`)
} else {
  console.log(
    'More than one person wrote to the bot. Each private chat id (yours is the one you see in your own account):',
  )
  for (const id of chats) console.log(`  ${id}`)
}
