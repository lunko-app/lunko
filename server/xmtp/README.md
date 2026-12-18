# Messaging server and Mia

`compose.yaml` runs the XMTP backend and PostgreSQL for local development, and `npm run smoke`
checks a DM both ways. `mia.ts` is Mia, the demo bot: a conversation with her is read by our server.

`npm run e2e` runs the phone's recovery key steps (`src/adapters/messaging/recovery-inbox.ts`, the same file the
app runs) against this stack: after «Replace the key» a phone keeps its installation and links a new device, on a
new account and on a phone that came back by the key; the new-device check and the clean-up after a revoke
(`new-devices.ts`, `revoked-devices.ts` beside it): a revoked device reads nothing new. It needs the stack and Lunko Edge for tokens
(`EDGE_URL`, default `http://127.0.0.1:8787`), so it stays out of `npm test`.

## Mia's money (`money.ts`, `refund.ts`)

- With `MIA_REFUNDS=on` she asks for 0.1 USDC on mainnet and sends a confirmed payment straight
  back. She does so only while she could send it back whole: today's limits have room, her SOL
  pays the refund fee above the floor, her USDC account is open, and the conversation has had
  fewer than three real requests today. Otherwise she asks for 0.001 SOL of practice money on
  devnet, which is not sent back.
- The app's "Say hi" names the person's money: `lunko://hello/solana` or
  `lunko://hello/solana-devnet`. A plain greeting gets real money when she can take it.

## Mia's language (`script.ts`)

- She never writes in the reader's own language, so the reader sees the translation on their own
  phone: English to a reader of any other language, Ukrainian to a reader of English. Names and
  tickers (Mia, LUNKO, SOL, USDC, SKR) stay in Latin letters, never inflected.
- The app's "Say hi" names the language the person reads: `lunko://hello/solana?lang=uk`
  (a region such as `en-GB` is allowed and ignored). A greeting without it keeps the language she
  already writes in in that conversation, else English.
- The rest of the conversation stays in the language of her latest greeting still in her database.
- Her wallet, before real money: about 0.01 SOL for fees and 0.01 USDC, which opens her USDC
  account so that no payer pays its rent.
- Her real-money requests per conversation and UTC day (`RealMoneyQuota`) are kept in
  `quota.jsonl` on her volume, written down before she sends the request, so a restart does not
  let her ask a fourth time in a day (a refund the ledger would then hold, `sender_limit`). A line
  holds the day and a keyed hash of the conversation, never its id; past days leave the file at
  start and on the retention timer. A request she cannot write down goes out in practice money.
- Real money stays off on the hosted Mia (`deploy/mia.fly.toml`) until her wallet is topped up and
  the operator turns it on (`MIA_REFUNDS=on`).

## Hosted start (`hosted.ts`) and the message stream (`stream.ts`)

- Hosted (`FLY_APP_NAME` set, or `NODE_ENV=production` as in her image), she starts only with
  every key, URL, folder and port she needs, each readable; otherwise she prints one
  `Mia cannot start hosted: <VARIABLE> …` line per problem, never a value, and exits with code 1.
  Locally nothing changes: missing keys are made and saved in `.local/`.
- A message whose handling fails is logged by the kind of failure and skipped. The stream failing
  or ending stops her with exit code 1 and a line that says why, after answers under way have had
  up to 200 s to finish; the platform starts her again.

## Health (`health.ts`)

With `MIA_HEALTH_PORT` she answers `GET /health`: 200 while her message stream is open, 503 while
it is not, with `realMoney` and, when it is on, `funds` (`low` means her wallet needs a top-up).
`server/uptime/check.mjs` reads it every 10 minutes, with Lunko Edge and the messaging server.

## Her watch over Lunko Edge (`edge-watch.ts`)

A line of its own outside Vercel and GitHub. Every 5 minutes she reads Edge's public `GET /health`
(beside `EDGE_URL`, or `EDGE_WATCH_URL`) and `GET /health/upstream`, and tells the operator's Telegram
chat once per change: Edge does not answer, Edge's own watcher has not run for 30 minutes or cannot read
its state, and when either is back. Which provider fails stays Edge's watcher's to tell. A change counts
once two rounds in a row agree, the second at least 4 minutes after the first (`/health` gets a second
try within a round), so one slow answer is never a message, and neither is a break of a minute or two
while the platform starts her again and again. The first message, once per volume, says that she watches.

What was seen and what was told live in `edge-watch.json` on her volume: a change stays owed until
Telegram takes it, so a failed send is said again on the next round, and a restart neither loses it nor
repeats it. One Telegram may have taken (no answer in time, a `5xx`) is said once more, no sooner than
4 minutes later, and then counted as told. A change that turned back before it could be told is not told. On only with the Fly secrets
`EDGE_WATCH_TELEGRAM_TOKEN` (a bot token) and `EDGE_WATCH_TELEGRAM_CHAT` (a chat id); without them the
log says `Edge watch off` and why, never a value. It starts before her messaging client, whose sign-in
comes from Edge: when her messaging cannot start, or its stream ends, she waits for the round under way
(at most a minute) before she exits, so each start the platform makes adds a round to the saved state and
starts in a row tell a down Edge once one comes 4 minutes after the first that saw it.

## What `retention.ts` does

- At start and every `SWEEP_EVERY_MS` (30 minutes), a pass deletes from Mia's own messaging
  database each message stored there longer than `SWEEP_AGE_MS` (22 hours), with the reactions
  folded into it. The delete is local: nothing is published, and the people she talks with keep
  their own copies.
- A pass is given up after `SWEEP_TIMEOUT_MS` (10 minutes). The next one starts after the last
  conversation that pass entered, goes to the end of the list and then round from the top, so a
  conversation that always fails or hangs is taken last and holds up none of the others. Three
  passes in a row that do not finish log one `Retention is late` line.
- Reactions and read receipts are deleted as they arrive; one that will not go is tried again by
  the next pass, while Mia runs.
- Her payment requests and her refund ledger keep their own terms (`refund.ts`).

## What it leaves

- Each conversation itself: the other side's inbox id, the group keys and the consent state.
- The messages of a conversation whose listing keeps failing or hanging.
- Reactions and read receipts that arrived while Mia was down, or whose delete failed before a
  restart: the message list does not show them on their own, so no pass finds them.
- The device-sync group made by releases before 7 December 2026, on a database that already had
  it.
- The bytes of deleted rows in free pages of her encrypted database file, until SQLite reuses
  them.

## Mia starts over

Mia knows that she has greeted someone only while her greeting is still in her database. Once a
pass has taken it, the next text in that conversation starts her script from the greeting again:
there is no separate marker of a greeting to outlive the message.

## Checks

```sh
npm run typecheck
npm test
```

## Android alerts

The hosted configuration allows signed HTTPS notifications only to Lunko Edge. Keep the destination allowlist to one exact host and private destinations disabled. This server never receives a Google installation token or an FCM sending credential. The phone registers an HTTP route only on opt-in. Direct delivery through Google from this server would expose the conversation topic. Test the hosted channel using an isolated environment before deploying any configuration change.
