# Messaging server and Mia

`compose.yaml` runs the XMTP backend and PostgreSQL for local development, and `npm run smoke`
checks a DM both ways. `mia.ts` is Mia, the demo bot: a conversation with her is read by our server.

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
