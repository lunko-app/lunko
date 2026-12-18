# Lunko Edge

Lunko Edge is the only part of LUNKO that talks to third-party services: market data, Solana RPC,
the swap provider, the @name registry and the messaging-token issuer. Provider keys live only in
its environment. The app and the site call these routes; nothing else.

This file is the contract. A route is described here before it is built, and the code follows it.

## Changes

One line per change, newest first.

- 2026-12-18 · v0.3.19 · `POST /devices/notifications` reads the action from the signed text when the body does not
  name it: the phones of `1.3.0` sign it but leave the field out.
- 2026-12-17 · v0.3.18 · Devices and the recovery key behind `DEVICES` (off unless `DEVICES=on`, which needs
  `sql/pending/2026-12-16-devices.sql` applied first): `POST /account/recovery`, `/account/restore` and `/devices/*`;
  every route that takes a device key turns it into its account through `edge.devices`, and a revoked key gets
  `401 device_revoked`. An account of 1.1.1–1.2.0 keeps working as before; its old code moves to a recovery key once.
  A deleted account comes back to the same inbox with its recovery key alone.
- 2026-12-15 · v0.3.17 · Token logos through Edge: `GET /logo?u=<https address>` fetches a logo only from the market's
  image hosts (`coin-images.coingecko.com`, `assets.coingecko.com`, `assets.geckoterminal.com`), never by a
  redirect and never above 256 KiB, and answers with the type its first bytes show (PNG, JPEG, GIF or WebP; an SVG
  or a page is `502 not_an_image`). The CDN keeps a logo a day. Any other address is `400 invalid_query` before
  anything is fetched. It counts in the general per-minute limit, not in the market reads.
- 2026-12-15 · v0.3.16 · Search by exact @name («Search by @name»): `POST /names/findable` turns a person's
  «Findable by handle» on or off (off until they turn it on), and `POST /names/find` answers a signed search
  with the inbox of a person who turned it on, or `inboxId: null` with the same answer for every other case.
  Only an account with a @name and a bound inbox may search; it counts 10 a minute in memory and a UTC day
  in the registry, by account (5, 20 or 40) and by network (200 and 1 000), all or none. Whom it looked for
  is written nowhere. One migration that only adds a table, applied before this version: sql/2026-12-15-name-findable.sql.
- 2026-12-14 · v0.3.15 · The limit all Solana reads share counts every call to the Solana providers on
  either network, the private rings and devnet included, and only what goes to the provider: an answer
  from Edge's cache, one joining a call on its way and a signed transaction count nothing there («Rate
  limit»). A stock the provider stops listing stays a stock for a day, and a failed read of the stock list
  is remembered for a minute and counted in the full `/health` report (`swap.stockList`). The watcher
  also reads the stock list, says when swaps are switched off in production, renews a failing mark with
  its weekly reminder, says a message Telegram may not have taken once more and then no more, and of two
  overlapping runs only one says a message still owed («Watcher»). No new secret and no migration.
- 2026-12-14 · v0.3.14 · Market, RPC and private-ring reads (`/market/*`, `/rpc/*`, `/spr/*`) count in a
  per-minute limit of their own, and every request that reads Solana mainnet, whichever route, counts in one
  more shared limit of 120 counted requests a minute per network per instance; a badge or Seeker check
  counts once, however many reads it makes («Rate limit»). A stock is known by every mint the swap provider lists, also one Edge does not show. The
  watcher says a recovery after two good runs in a row, says again a message Telegram may not have taken,
  forgets a switched-off provider without a message, skips its market read when a person's read answered
  in the last 10 minutes, and ends within the function's 30 s whatever hangs («Watcher»). Vercel Schedules
  call the sweep and the watcher instead of Cron Jobs (`EDGE_SCHEDULER`). No new secret and no migration.
- 2026-12-14 · v0.3.13 · A watcher of the providers (see «Watcher»): every 10 minutes the scheduler calls
  `GET /cron/probe`, which reads Solana mainnet (`getSlot`), market data (one SOL price) and swaps (one
  quote without a wallet) and tells the operator's chat when one starts failing and when it works again;
  `GET /health/upstream` says in public whether all worked at the last run, and the full `/health` report
  which one fails (`watcher`). Tokenized stocks are neither bought nor sold from the places «Where stocks
  are traded» lists: `POST /swap/order` with a wallet and `POST /swap/submit` answer
  `422 stocks_unavailable_here`; prices, quotes without a wallet, the stock list, order status and swaps
  of ordinary tokens stay open everywhere while the stock list can be read. Signing in and the account's
  own routes count in a per-minute limit of their own, so market and RPC reads never starve them. No new
  secret and no migration.
- 2026-12-13 · v0.3.12 · Limits that new accounts and other instances do not lift (see «Limits»): new
  @names (`POST /names`), wallet checks, reports and feedback count a UTC day per client network in the
  database, so every instance counts the same. A new @name may carry a proof of work (`GET /names/pow`);
  without one an IPv4 address stops at `NAME_CLAIMS_PER_DAY` (`429 limit_reached`). `POST /names/wallet`
  takes a check the asking account signed (`NAME_WALLET_CHECK=signed` refuses one nobody signed). Every
  device challenge works once, the inbox check aside. The path forms of the lookups are gone (`404`). A
  batch on `/spr/:cluster/rpc` costs one per item, the indexer takes no batch, and a proving key waits
  10 s for its headers and is cut after 10 s without a byte. The per-minute limit counts the IPv6 /48 too
  (16 times the limit) and clears ended windows every minute. Edge reads a market or swap answer up to a
  size (4 MiB, 2 MiB); the same AI explanation asked at once makes one model call. With
  `NAMES_DATABASE_CA` the database's certificate and its host are checked (`npm run check:database`).
- 2026-12-13 · v0.3.11 · `POST /rpc/:cluster` (see «Solana RPC»): while the provider refuses for its rate
  limit or its credits (`429`, `402`), light reads go to the cluster's public endpoint, within a limit of
  our own. A payment found is kept in the instance's memory (a finalized one a day), and the same requests
  of one item on their way at once share one call, never a lookup of a payment. Answers keep every number
  exact (a u64 such as `rentEpoch` used to lose precision); one put together from memory stays within the
  same 4 MiB as one from the provider (`502 upstream_too_large`), and one with neither `result` nor
  `error` is `502 upstream_unavailable`. The full `/health` report counts the calls, the items, the public
  endpoint and the memory (`rpc`). `npm run replay:rpc` replays a day of the app's RPC traffic.
- 2026-12-11 · v0.3.9 · `.skr` claim in the app while site reservations are off: `POST /seeker/challenge`
  answers for `{ "kind": "device", "publicKey" }` (`400 invalid_for` for any reservation kind while
  `RESERVATIONS=off`), so a wallet that owns `<name>.skr` on Solana mainnet can sign in and claim `@name`
  through `POST /names` in onboarding whether reservations are on or off.
- 2026-12-11 · v0.3.8 · Recent pool trade pressure (`GET /market/pools/solana/:pool/trades`), two-sentence
  AI Living Card explanation (`POST /ai/explain`, structured card facts only, never chat text or addresses),
  and xStocks ticker matching (`NVDAx` -> `NVDA`) in `GET /market/search`.
- 2026-12-10 · v0.3.7 · Charts for the asset page: `GET /market/coin/:id/ohlc?days=` serves a
  coin's candles (`1`, `7`, `30`, `365`, `max`; the provider has none shorter than 30 minutes, so
  there is no hour); `GET /market/token/solana/:mint/chart` takes `range=1h` (minute candles) and
  `range=max` (the whole history, paged back half a year at a time). `range=1y` now really covers a
  year: it asks a second page, where it used to show the half year one answer holds. Every range is now
  a span of time before the newest candle: a quiet pool has no candle for a minute without trades, so
  its last 60 minute candles could reach back hours under «1h». Token candles now ask for empty
  intervals too: a minute without trades comes as the last close with no volume, so the line stays
  flat there instead of sloping smoothly through time nobody traded.
- 2026-12-10 · v0.3.6 · In-app feedback (see «Feedback»): `POST /feedback` forwards what the person wrote,
  the screenshots they picked and four facts about the phone, all signed by the device key, to the
  operator's Telegram bot, and keeps none of it: only counters per UTC day (`edge.feedback_counts`, an
  account under a keyed hash). Screenshots lose every metadata segment on the way. The @name goes only
  with the person's tick, read from the signing key. `GET /cron/sweep` gains a fourth part that deletes
  the counters of days that are over; `/health` gains `feedback: { store, telegram }`. Needs
  `sql/2026-12-10-feedback-counters.sql`.
- 2026-12-09 · v0.3.5 · Account deletion and reports (see «Account deletion and reports»):
  `POST /account/delete` deletes the @name of the key that signs, its inbox binding and its bound wallet,
  and holds the name and its look-alikes from others for the hold term (`NAME_HOLD_MS`, `edge.name_holds`);
  `POST /reports` keeps a report the person built and saw (`edge.reports`) for 30 days, within limits
  counted from the stored reports; the panel reads them with `POST /admin/reports`. Both routes spend
  their challenge. `GET /cron/sweep` ends the holds whose term passed and removes old reports, each
  part on its own. `/health` gains `reports: { store }`. Needs
  `sql/2026-12-10-account-deletion-and-reports.sql`.
- 2026-12-08 · v0.3.4 · The operator panel (see «Operator panel»): `POST /admin/challenge`,
  `/admin/session`, `/admin/overview`, `/admin/names` and `/admin/traffic`, read-only, opened with a
  wallet listed in `ADMIN_WALLETS`; without one they do not exist. Traffic comes from the site's Web
  Analytics through Edge (`VERCEL_ANALYTICS_*`). `/health` gains `admin: { on, traffic }`. No new
  table: the panel reads the ones Edge has.
- 2026-12-08 · v0.3.3 · Pools come with their composition (`include_composition=true`: the balance
  and dollar liquidity of each side) on `GET /market/token/solana/:mint` and
  `GET /market/pools/solana/multi`. `total_reserve_in_usd` is the token's own side, which a pool of a
  look-alike token inflates; money counts by the side of SOL, USDC or USDT. Take the pools from
  `/pools` (by volume) and their composition from `/pools/multi`: the token's own three top pools are
  look-alikes for USDC and SOL (08.12: $27 thousand of money side for USDC there, $32 million so).
- 2026-12-08 · v0.3.3 · Lookups carry the name in a JSON body (see Conventions, Lookups): the hosting
  provider's request log kept `/names/<name>/…` beside the caller's address. New `POST /names/check`,
  `/names/wallet`, `/names/seeker`, `/reservations/handoff`, each with the answer of its path form;
  the inbox check is `POST /names/inbox` from the start (`POST /names/:handle/inbox` never shipped).
  The path forms stay until the app, Mia and the site move.
- 2026-12-08 · v0.3.3 · `GET /market/token/solana/:mint/pools`: one provider page (up to 20) of a
  token's pools by 24-hour volume, unfiltered, for the Living Card's "Details". The default order of
  the provider put pools of look-alike tokens with billions of fake liquidity on top for USDC and SOL.
- 2026-12-08 · v0.3.3 · `POST /inbox/bind` and `POST /names/inbox` (see «@name ↔ inbox»): a
  @name is linked to the XMTP inbox whose identity key the same phone holds, and an account asks only
  "is this inbox @name's?", counted per account. New tables `edge.inboxes` and `edge.inbox_nonces`
  (`sql/2026-12-08-inbox-bindings.sql`); `/health` names the inbox store. New dependencies `@noble/curves`
  and `@noble/hashes` 2.4.0, the app's versions, for the secp256k1 recovery and keccak-256. A
  challenge is accepted only as the exact text Edge issued: an edited one is `400 invalid_nonce`, not
  a 500 from the database further on.
- 2026-12-08 · v0.3.2 · Review of v0.3.1. `lunko` is kept back anywhere in a name again, but in a
  surname (`lunkov…`, `lunkova…`: `olena_lunkova` stays free); the other service words also in the
  plural (`admins`) and joined to `my`, `get`, `try`, `ai`, `id`, `app`, `hq`, `official` or a
  two-letter country code (`getadmin`, `support_ua`). Only an address refuses at its daily limit: an
  IPv6 /64 at `RESERVATION_LIMIT_PER_DAY` (20), an IPv4 address at `RESERVATION_CAP_PER_DAY_V4` (300),
  since a crowd behind one carrier address must still get in. Past 20 from one IPv4 address, 100 from
  a /24, 40 from a /56, 200 from a /48 (`RESERVATION_RAMP_V4_24`, `_V6_56`, `_V6_48`) each new proof
  of work is harder (×2 a step, up to ×16), never refused; a `GET /reservations/pow` challenge carries
  its difficulty, and one easier than the network now needs answers `403 bot_check_failed`.
  `RESERVATION_LIMIT_PER_DAY_V4_24`, `_V6_56` and `_V6_48` are gone. The hardest ramp counts, never
  their product: the proof of work is at most ×16 in all. Every request and response body of the site
  stays as in v0.3.1 (the challenge carries its difficulty inside it). A wave once opened for a
  reservation stays open (status `waveOpen`, the move,
  the Telegram message), even if its invites drop. The sweep stops sending at the first send that
  failed or may have gone out, and the rest waits for the next run without losing a try
  (`telegram.stopped`); Telegram's `401`/`404` pause it with no try counted; its 20 s count from the
  start of the run. A new link of the chat keeps a send in flight. An index on
  `edge.reservation_limits (day)`.
- 2026-12-08 · v0.3.1 · Review of v0.3. The daily limits count each network on its own: one address
  (an IPv6 /64), an IPv4 /24, an IPv6 /56 and /48 (`RESERVATION_LIMIT_PER_DAY_V4_24`, `_V6_56`,
  `_V6_48`), all of them or none; there is no daily ceiling and no `429 daily_ceiling` any more:
  past `POW_RAMP_FROM` reservations of the day each new proof of work is harder (`POW_RAMP_STEP`, up
  to ×16). A reservation that is not made gives its counts back. An invite counts only from another
  network (/24, /48) than the card's. Service words are kept back only where they stand as a word of
  their own (`supporter`, `badminton`, `olena_lunkova` are free). `POST /reservations/transfer/confirm`
  takes a fresh key or passkey proof only (`400 invalid_proof` for a session). A Genesis Token gives
  wave 1 to one reservation, ever: a move or a delete does not free it. While `RESERVATIONS=off`,
  `POST /reservations/delete`, `POST /telegram/unlink`, the bot's `/stop`, `GET /cron/sweep` and the
  passkey challenge for `delete` and `telegram` still answer. The sweep reports `purged` and
  `telegram.unsure`: a send that may have gone out (no answer in time, a `5xx`) is never repeated.
- 2026-12-08 · v0.3 · The reserve, the review items of the reservation routes, the Telegram bot of
  one message. `GET /names/:handle` answers `reserved` with its `group` (`service`, `crypto_finance`,
  `common_words`, `places`, `brands`) before the registry is asked; every look-alike spelling of a
  listed name is reserved with it, and service words are kept back anywhere inside a name.
  `POST /seeker/challenge` takes the name and the key the sign-in is for, and the statement names
  the name; the `.skr` sign-in of `POST /reservations` and `POST /names` counts only for that name
  and key. `POST /reservations/delete` takes a fresh key or passkey proof only. The QR move waits
  for the page: the phone's scan answers `202 waiting_confirmation`, the page confirms or declines
  with `POST /reservations/transfer/confirm`, and the phone, asking again, hears `200 transferred`;
  `GET /reservations/handoff/:watch` adds the states `confirm` and `declined` and `expiresAt`. The
  limit per address counts an IPv6 /64 as one address. A reservation lapses 30 days after its wave opened for it (status `moveBy`);
  deleting or lapsing takes its invite back. A name moved to the app keeps its founder number. A
  spent challenge, code or proof stays spent 5 minutes past its expiry, by Edge's clock. New:
  `POST /telegram/link`, `POST /telegram/unlink`, `POST /telegram/webhook`, `GET /cron/sweep`, status
  `telegram`, health `reservations.telegram` and `reservations.sweep`. A passkey reservation may hold
  one backup Name Key: `POST /reservations/backup-key` adds, replaces or removes it with a fresh
  passkey proof, and the backup key then answers for the reservation wherever a secret-key proof
  works; status `backupKey`.
- 2026-12-07 · v0.2 · Fourth review: `POST /swap/submit` answers `422 submit_rejected` only for the
  refusals the provider documents (`-32602`, `-32003`, `-32002` with its reasons); any other error,
  a code Edge does not know included, is `202` unknown. A `.skr` lookup gives up after 5 s, so the
  app hears `503 name_check_unavailable` before its own time limit, and a failed one is logged by
  its kind; `POST /reservations` looks at the `.skr` hold before it spends the proof-of-work and
  the key challenge. The name rules say when the `.skr` hold ends: `SKR_HOLD_UNTIL` stays unset
  until the date the first wave opens is known, and is then that date plus 30 days. Set, it must be
  an ISO time with its zone, and whole-number settings, `PORT` included, take digits only: anything
  else stops the start, naming the variable.
- 2026-12-07 · v0.2 · Third review: `POST /swap/submit` answers `202` unknown also on a provider
  `5xx`, an internal error or a `200` nobody can read (only a refusal before the provider took the
  transaction says `502`/`503`); a `.skr` lookup that cannot read mainnet answers
  `503 name_check_unavailable` with `retry-after: 60` and is not tried again for that minute;
  production needs `RPC_MAINNET_URL`; `GET /health` shows the `.skr` hold (`names.skrHold`);
  `POST /swap/order-status` takes the order's `inputMint` and `outputMint` and sums only entries in
  them (an entry in another token gives `mismatch`); a key that already holds a name equal to a
  `.skr` name gets `200 already_yours`; `RATE_LIMIT_PER_MINUTE` and `XMTP_JWT_TTL_SECONDS` stop the
  start when they are not a usable integer.
- 2026-12-07 · v0.2 · Second review: reservation routes are off and no wave is open unless
  `RESERVATIONS=on` and `OPEN_WAVE` say so, whatever `NODE_ENV` says, and `GET /health` shows both;
  the `.skr` hold stays with the switch off; `POST /swap/order-status` takes the order's `inAmount`
  and works out `outcome` from the sums (`mismatch` when they do not add up, status `unknown` when
  the provider's is new); `POST /names/:handle/wallet` (its `GET` form goes once Mia and the app send
  the `POST`); the look-alike column ships apart from the reservation tables (see `sql/`).
- 2026-12-07 · v0.2 · Review fixes: `POST /swap/order` and `POST /swap/order-status` replace their
  `GET` forms, so a wallet address or a transaction signature never sits in a path or query; order
  status answers its fills, reverts and an `outcome`; the crypto section leaves out real-world assets;
  reservation routes are off in production until `RESERVATIONS=on`; a request path no parser can
  read answers `400 invalid_path`.
- 2026-12-07 · v0.2 · Settled while building: a secret Name Key is stored only as a hash of its
  public key; a wallet sign-in nonce works only for the route family that issued it
  (`/wallet/challenge` or `/seeker/challenge`); `POST /swap/submit` answers `202` when the outcome
  is unknown; proof errors are listed under Reservation proofs; look-alike names are unique in the
  database itself; a name check that needs mainnet answers `502`–`504` when mainnet cannot be read.
- 2026-12-07 · v0.2 · New: Name reservation, Seeker verification, Market lists and asset pages,
  Swap, CORS for the site. Errors from providers no longer name the provider or its status;
  market routes answer `404 no_data` and serve the last good answer (`stale: true`) when the
  provider fails. The registry checks look-alike names and the name form for the app too.

## Conventions

| Topic             | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Base URL          | `https://lunko-edge.vercel.app` (later `https://api.lunko.app`); local `http://127.0.0.1:8787`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Format            | JSON in and out; a request body needs `content-type: application/json`. A body over its route's limit answers `413`, counted as it arrives, with a `content-length` or without one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Errors            | `{ "error": "<code>", "message": "<English, for developers>" }`, sometimes with extra fields named per route. Screens never show `message` or the code: they map `error` to their own human text                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Codes             | 400 bad input · 401 bad or expired proof · 403 not allowed · 404 no such thing · 405 wrong method · 409 conflict · 413 body too large · 415 not JSON · 422 the provider refused the request · 429 too many requests · 502/503/504 a provider is unavailable or too slow                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Provider failures | `502 upstream_unavailable`, `503` when the provider is rate limiting us, `504 upstream_timeout` when it does not answer in time. The message never names the provider, its URL, status or body                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Paths             | An unknown path answers `404 not_found`; a path no URL parser can read (such as `//`) answers `400 invalid_path`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Rate limit        | Three separate limits of 120 requests per minute per client network (`RATE_LIMIT_PER_MINUTE`): one for the routes of signing in and of the account itself (`POST /auth/challenge`, `/auth/messaging-token`, `/names`, `/names/check`, `/inbox/bind`, `/wallet/challenge`, `/wallet/bind`, `/seeker/challenge`, `/names/inbox`, `/names/seeker`, `/names/wallet`, `/wallet/unbind`, `/wallet/seeker-badge`, `/account/delete`, `/reports`, `/feedback`, `GET /names/pow`), none of which asks a market or swap provider; one for market, RPC and private-ring reads (`/market/*`, `/rpc/*`, `/spr/*`); and one for every other route, so a burst of reads starves neither signing in nor swaps. Every call to the Solana providers, on either network, also counts in a fourth limit of the same size that all routes share: each item of `/rpc/:cluster` and `/spr/:cluster/rpc` that goes to the provider (a batch of N counts what of it goes out; an answer from Edge's cache, one joining the same call on its way and a signed transaction count nothing there), each `/spr/:cluster/indexer` call, and each lookup past Edge's copy on the routes that read mainnet for a `.skr` name or the Seeker badge (`/names/check`, `/names` and the reservation routes while the `.skr` hold is on, `/names/seeker`, `/seeker/verify`, `/wallet/seeker-badge` with `show`, and a claim's `.skr` owner check). A lookup counts once, however many reads it makes (up to 8 for `/wallet/seeker-badge` and `/seeker/verify`, up to 3 for `/names/seeker`); a claim of a held `.skr` name looks up twice (the hold, then the owner) and counts twice. On those routes a `.skr` name read in the last 10 minutes and a wallet's Seeker facts read in the last minute come from Edge's copy and count nothing; the badge and the owner check are read fresh, each behind a signed, single-use challenge, and counted before it is spent. So one network makes at most 120 counted calls a minute per instance to the Solana providers, whichever routes it uses (`429 rate_limited`, nothing read), plus the signed transactions it sends, which only the read limit counts, so reads never hold back a payment. A network is an IPv4 address, or an IPv6 /64 and, at 16 times the limit, the /48 around it, read from the proxy's header after trimming brackets, port and zone id (an IPv4 address mapped into IPv6 counts as itself; an address that cannot be read counts in one shared bucket). Counted in memory per instance; `429 rate_limited` with `retry-after` in seconds. A JSON-RPC batch of N on `/rpc/:cluster` or `/spr/:cluster/rpc` costs N. Some actions also count a day per network («Limits») |
| CDN caching       | Successful `200` GET answers of the public market routes carry `cache-control: public, max-age=0, s-maxage=<S>, stale-while-revalidate=<W>` and `vary: origin`: prices, global, a token and its info, pools and holders, pools and trades 10/20 s; list, trending, search, a coin and `/swap/equities` 30/60 s; charts, candles and holder history 60/300 s. Every answer carries its own `asOf`. `GET /health/upstream` 60/60 s. Every other route, every error and every other method answer `no-store`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| CORS              | Only `https://lunko.app` and, outside production, the site's local addresses `http://127.0.0.1:4180`, `:4181`, `:5180` and the same ports on `localhost` (`CORS_ORIGINS`). Preflight `OPTIONS` from another origin gets `403 origin_not_allowed`. The app sends no `Origin` and is not affected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Logs              | One line per request: method, route template, status, time. Never a @name, a key, an address, a code, a message text or a body                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Lookups           | A @name, an address, an inbox or a watch token goes in a JSON body, never in a path or a query: the hosting provider's request log keeps the path and the query beside the caller's address, and would show who looks up whom. Each such route is a `POST`; the old path forms answer `404`. A public card (`GET /cards/:code`) is a link made to be shared and stays                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Signing           | Edge never signs a transaction and never holds funds or keys of people. Every money transaction is signed by the person's wallet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

### Proofs

A device key is an Ed25519 key that the phone makes for itself. Signed messages are UTF-8 text, lines
joined with `\n`, no trailing newline, and always name their purpose.

| Proof                        | Body field                                                                        | How                                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Challenge                    | —                                                                                 | `POST /auth/challenge` → `{ "nonce", "expiresAt" }`, valid 120 s. It works once (`409 nonce_used`), on every route but the inbox check (see «@name ↔ inbox»)                                                                                                                                                         |
| Device signature             | `publicKey` (64 lowercase hex), `nonce`, `signature` (128 lowercase hex)          | Ed25519 over the route's message                                                                                                                                                                                                                                                                                     |
| Messaging identity signature | `identitySignature` (130 lowercase hex: `r‖s‖v`, `v` 27 or 28, 0 or 1 also)       | The phone's XMTP identity key (secp256k1) signs the same text as an Ethereum personal message (EIP-191), as the SDK's `LocalSigningKey.sign({ text })` does. Edge recovers the address and derives the inbox from it; a high `s` is refused                                                                          |
| Wallet sign-in               | `wallet: { "address", "message", "signature" }` (message and signature in base64) | The fields from `POST /wallet/challenge` or `POST /seeker/challenge`, signed with wallet-standard `signIn`, or the same text built with `createSignInMessageText` and signed with `signMessage` (Seed Vault has no `signIn`). Edge accepts only the exact text it issued; each nonce works once and lives 10 minutes |

## Limits

Every route counts against the per-minute limit (see Conventions), in each instance's memory: it keeps at
most 100 000 networks, clears the windows that ended every minute, and when it is full of live ones a new
network shares one bucket until windows end. Some actions also count a UTC day per client network, in the
database, so that every instance counts the same and new accounts do not lift the limit:

| Action                                            | From an address (IPv4, IPv6 /64)                                       | From its wider network (IPv4 /24; IPv6 /56, /48)                        | Past it               |
| ------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------- |
| New @name (`POST /names`), no proof of work       | p                                                                      | /24: 5p; /56: 2p; /48: 10p                                              | `429 limit_reached`   |
| New @name with a proof of work (`GET /names/pow`) | IPv4: 15p, the work doubling every p past p (at most 16 times); /64: p | never refused: the work doubles past 5p, 2p and 10p, every as many more | `429 limit_reached`   |
| Wallet check (`POST /names/wallet`)               | 200                                                                    | 1 000                                                                   | `429 rate_limited`    |
| Search by @name (`POST /names/find`)              | 200 (`NAME_FIND_NETWORK_ADDRESS`)                                      | 1 000 (`NAME_FIND_NETWORK_WIDE`)                                        | `429 network_limited` |
| Report (`POST /reports`)                          | 40                                                                     | 120                                                                     | `429 rate_limited`    |
| Feedback (`POST /feedback`)                       | 15                                                                     | 50                                                                      | `429 rate_limited`    |

p is `NAME_CLAIMS_PER_DAY` (default 50). Every address that cannot be read counts as one and the same.
Every refusal carries `retry-after` until midnight UTC, and counts nothing. Each count is a row of
`edge.reservation_limits` under a keyed hash of the action, Edge's UTC day and the network (HMAC-SHA-256
with `AUTH_CHALLENGE_SECRET`): it holds no address, and one day's rows match nothing of another day's;
rows older than a week go with the next count. A count whose action then does not happen gives it back:
a name already taken, a report or a feedback that its account's own limit refuses, a feedback that surely
did not reach the operator. The accounts' own limits come on top (see «Account deletion and reports»,
«Feedback»).

## Market

Data comes from CoinGecko (Analyst plan) and its on-chain data from GeckoTerminal. The key stays on
Edge. Every market answer has the same envelope:

```json
{
  "data": {},
  "asOf": "2026-12-07T10:00:00.000Z",
  "cache": "hit",
  "stale": true,
  "attribution": [{ "text": "Data provided by CoinGecko", "url": "https://www.coingecko.com/en/api" }]
}
```

| Field         | Meaning                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------- |
| `asOf`        | When Edge took the data from the provider. Screens show it as "as of". Never older than 24 hours                 |
| `cache`       | `hit` or `miss`, for diagnostics                                                                                 |
| `stale`       | Present and `true` only when the provider failed and Edge answers with its last good copy (at most 24 hours old) |
| `attribution` | Lines the screen shows next to the data                                                                          |

`404 no_data` means the provider has no data for that asset: the screen says "No data", never zero.
Edge remembers a `no_data` answer for 5 minutes. It reads at most 4 MiB of a provider's answer: a larger
one counts as the provider failing (`502 upstream_unavailable`, or the last good copy with `stale`).

### Market item

Lists, trending and search return items of one shape:

```json
{
  "kind": "coin",
  "id": "jupiter-exchange-solana",
  "symbol": "JUP",
  "name": "Jupiter",
  "image": "https://…",
  "mint": "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  "price": 0.51,
  "change24h": -2.3,
  "marketCap": 1200000000,
  "volume24h": 31000000,
  "rank": 57,
  "stock": null
}
```

| Field                             | Meaning                                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `kind`                            | `coin` (CoinGecko coin), `token` (a Solana token known only on-chain), `stock` (tokenized stock)                                                                                           |
| `id`                              | CoinGecko coin id for `coin`; the mint for `token` and `stock`                                                                                                                             |
| `mint`                            | The Solana mint to buy or sell; `null` when the asset has no Solana mint (it can be shown, not traded). SOL is given as the wrapped SOL mint `So11111111111111111111111111111111111111112` |
| `price`, `marketCap`, `volume24h` | US dollars; `null` when unknown                                                                                                                                                            |
| `change24h`                       | Price change over 24 hours, percent; `null` when unknown                                                                                                                                   |
| `rank`                            | CoinGecko market-cap rank or `null`                                                                                                                                                        |
| `stock`                           | `{ "ticker": "AAPL", "provider": "xstocks" }` for `stock`, else `null`. One ticker can have several mints, one per provider: each is its own item, and screens never pick one silently     |

### Routes

| Route                                                          | What                                                                                                              | Cache       |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------- |
| `GET /market/global`                                           | Market-wide numbers for the market colour                                                                         | 5 min       |
| `GET /market/price?ids=solana,usd-coin&vs=usd,uah`             | Prices of up to 25 coins in up to 5 currencies                                                                    | 60 s        |
| `GET /market/list?section=&sort=&page=`                        | A section of the Market screen                                                                                    | 5 min       |
| `GET /market/trending`                                         | Trending coins and trending Solana tokens                                                                         | 5–10 min    |
| `GET /market/search?q=`                                        | Search coins, Solana tokens by mint, and stocks by ticker                                                         | 10 min      |
| `GET /market/coin/:id`                                         | Asset page of a CoinGecko coin                                                                                    | 2 min       |
| `GET /market/coin/:id/chart?days=`                             | Price, volume and market-cap chart of a coin                                                                      | 5 min – 6 h |
| `GET /market/coin/:id/ohlc?days=`                              | Price candles of a coin                                                                                           | 5 min – 6 h |
| `GET /market/token/solana/:mint`                               | On-chain token: price, supply, liquidity, 24 h volume, largest pools with their composition (raw provider `data`) | 10 min      |
| `GET /market/token/solana/:mint/info`                          | Holders count and distribution, issuer rights, GT Score (raw provider `data`)                                     | 10 min      |
| `GET /market/token/solana/:mint/pools`                         | Up to 20 pools of the token by 24 h volume, unfiltered (raw provider `data`)                                      | 10 min      |
| `GET /market/token/solana/:mint/holders`                       | Up to 40 largest holders with exchange and protocol labels (raw provider `data`, beta)                            | 1 h         |
| `GET /market/token/solana/:mint/holders-chart?days=7\|30\|max` | Number of holders over time (raw provider `data`, beta); default 7                                                | 1 h         |
| `GET /market/token/solana/:mint/chart?range=`                  | Price candles of a token from its pools                                                                           | 5 min – 6 h |
| `GET /market/pools/solana/multi?addresses=`                    | Up to 30 pools: locked liquidity share, exchange and composition (raw provider `data`)                            | 1 h         |

#### `GET /market/list`

| Parameter            | Values                                                                                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `section` (required) | `crypto` — Solana tokens without stablecoins and real-world assets · `memes` — Solana meme coins · `rwa` — real-world assets with a Solana mint, without tokenized stocks · `stocks` — tokenized stocks that the swap provider trades |
| `sort`               | `cap` (default) · `volume` · `gainers` · `losers`                                                                                                                                                                                     |
| `page`               | 1–5, 50 items per page                                                                                                                                                                                                                |

`data`: `{ "section", "sort", "page", "pageSize": 50, "total", "items": [Market item] }`.

- `crypto`, `memes`, `rwa`: the top 250 by market cap of the CoinGecko category (`solana-ecosystem`,
  `solana-meme-coins`, `real-world-assets-rwa`), keeping only items with a Solana mint; `crypto`
  drops stablecoins and the top 250 of the RWA category (they have their own section), `rwa` drops
  tokenized stocks.
- `stocks`: the swap provider's list of tokenized stocks, priced on-chain (price, 24 h change,
  market cap, 24 h volume from GeckoTerminal).
- `gainers` and `losers` sort by `change24h` and leave out items with less than $100 000 of 24 h
  volume, so that a thin market never tops the list.

#### `GET /market/trending`

`data`: `{ "coins": [Market item], "solana": [Market item] }`. `coins` are CoinGecko's trending coins
(each with its Solana mint or `null`); `solana` are the base tokens of the trending Solana pools over
24 hours (`kind: "token"`), without SOL and stablecoins.

#### `GET /market/search?q=`

`q`: 1–64 characters. A Solana address returns that token (`kind: "token"`, or `stock` when it is a
tokenized stock). Other text returns up to 20 CoinGecko coins with prices and the tokenized stocks
whose ticker starts with `q`. `data`: `{ "query", "items": [Market item] }`.

#### `GET /market/coin/:id`

`id`: a CoinGecko coin id (`a–z`, digits, `-`). `data`:

```json
{
  "id": "solana",
  "symbol": "SOL",
  "name": "Solana",
  "image": "https://…",
  "mint": "So11111111111111111111111111111111111111112",
  "rank": 6,
  "categories": ["…"],
  "description": "Plain text in English, at most 600 characters",
  "homepage": "https://…",
  "price": { "usd": 0, "eur": 0, "uah": 0 },
  "marketCap": { "usd": 0, "eur": 0, "uah": 0 },
  "fdv": { "usd": 0 },
  "volume24h": { "usd": 0 },
  "high24h": { "usd": 0 },
  "low24h": { "usd": 0 },
  "change": { "1h": 0, "24h": 0, "7d": 0, "30d": 0, "1y": 0 },
  "supply": { "circulating": 0, "total": 0, "max": null },
  "ath": { "usd": 0, "date": "…" },
  "atl": { "usd": 0, "date": "…" },
  "lastUpdated": "…"
}
```

Unknown numbers are `null`. Currencies: `usd`, `eur`, `uah`.

#### `GET /market/coin/:id/chart?days=`

`days`: `1`, `7` (default), `30`, `90`, `365`, `max`. `data`:
`{ "days", "prices": [[ms, usd]], "volumes": [[ms, usd]], "marketCaps": [[ms, usd]] }`, oldest first.
Points are 5 minutes apart for one day, hourly up to 90 days, daily beyond. Cache: 5 min (1 day),
15 min (7), 1 h (30), 6 h (longer).

#### `GET /market/coin/:id/ohlc?days=`

`days`: `1` (30-minute candles), `7` and `30` (4-hour), `365` and `max` (4-day): the provider's own
steps, and none shorter than 30 minutes, so an hour has no candles. `data`:
`{ "days", "candles": [[ms, open, high, low, close]] }`, oldest first, in US dollars; the time is
the candle's close; a row with a missing value is left out. No volume: the app takes it from the
chart above. Cache: as the chart. Errors: `400 invalid_coin`, `400 invalid_query`, `404 no_data`.

#### `GET /market/token/solana/:mint/pools`

One provider page of the token's pools, asked with `sort=h24_volume_usd_desc&include=dex&page=1`.
The provider's default order (liquidity and volume together) puts pools of look-alike tokens with
fake liquidity first: MONERO / USDC at $5.9 billion, made a few days earlier. `data` is the
provider's answer unchanged: `data` (pools, the same record as the pools `included` with the
token: `attributes.name`, `reserve_in_usd`, `volume_usd.h24`, `transactions.h24`,
`pool_created_at`, `price_change_percentage.h24`) and `included` (exchange names).

Edge does not filter. The token can be the base or the quote of a pool, `relationships.base_token`
and `quote_token` say which: a stablecoin is almost never the base (USDC on 08.12: base in 0 of 20,
SOL 4, WIF 9), so "only pools where the token is the base" would leave USDC with nothing. The app
picks: pools where the token is the base, or else those where it is the quote; the 24-hour change
only from a pool where it is the base (`price_change_percentage` is the base token's); no pool
without liquidity. Errors: `400 invalid_address`, `404 no_data`. The total liquidity for the risk
signals still comes from `total_reserve_in_usd` of `GET /market/token/solana/:mint`.

#### `GET /market/token/solana/:mint/chart?range=`

For tokens and tokenized stocks that CoinGecko does not list as coins. `range`: `1h` (minute
candles), `1d` (15-minute), `7d` (default, hourly), `30d` (4-hour), `90d` and `1y` (daily), `max`
(daily). Each range but `max` keeps only its span before the newest candle (an hour, a day, 7, 30,
90 or 365 days): a count of candles is not a span of time. Empty intervals are asked for, so a
minute without trades comes as the last close with volume 0 and the line stays flat there. The provider answers at most half a year a call, so `1y` asks a second page, and `max` pages back up to six times (about three years) until a
page is empty; a page that fails fails the answer, a page with no data ends the history. `data`:
`{ "range", "candles": [[unixSeconds, open, high, low, close, volumeUsd]] }`, oldest first, in US
dollars. Cache: 2 min (1h), 5 min, 15 min, 1 h, 6 h.

Holders data is beta at the provider: when it is missing the screen says "No data". Holder
addresses are never matched with LUNKO @names, and no list of the most profitable traders exists
.

## Name reservation

A @name can be reserved on the site before the app, without e-mail or phone number. The reservation
is bound to a **Name Key**: a passkey (WebAuthn, relying party `lunko.app`) or a secret key (an Ed25519
key the browser makes and the person saves as a link, QR or file). The same registry serves the site
and the app: a reserved name is taken for everyone else, and moving it to the phone changes its
owner from the Name Key to the device key. Edge stores the name, a hash of the secret key's public
key (or the passkey's credential id and public key, which it needs to check the passkey, and a hash
of the public key of its backup Name Key, if it has one), the founder number, the Lunko colour, the
card code, an invite count and a keyed hash of the network it came from (an IPv4 /24, an IPv6 /48;
until 30 days after the last wave opened). It never stores an e-mail, a phone number, a wallet
address, an X account, an IP address or a secret key itself.

Reservation is switched off until `RESERVATIONS=on` and no wave is open until `OPEN_WAVE` names one,
whatever `NODE_ENV` says: a deploy that leaves them out opens nothing. `GET /health` shows what the
instance read (`reservations.switch`, `reservations.openWave`, and the `.skr` hold as
`names.skrHold`: `on`, and `until`, `null` while it does not end). While it is off, every route under
`/reservations/`, `/seeker/`, `/cards/`, `/telegram/` and `/cron/` answers `404 not_found` as if it
did not exist, preflight included, but for what a person may always do with their data and the sweep
that keeps the terms: `POST /reservations/delete`, `POST /telegram/unlink`, `POST /telegram/webhook`
(`/stop` forgets the chat; `/start` connects nothing), `GET /cron/sweep`, and
`POST /reservations/passkey/challenge` for `delete` and `telegram` only (`400 invalid_action`
otherwise), and `POST /seeker/challenge` for `{ "kind": "device", "publicKey" }` only (`400 invalid_for`
otherwise) so a `.skr` owner can verify ownership and claim their matching `@name` in the app. `/names`
answers either way, the reserve and the `.skr` hold included (see the name
rules).

### Name rules

- `a–z`, `0–9` and `_`, 4–20 characters, upper case is lowered; starts with a letter; no `__`; no `_`
  at the end.
- A name that differs from a taken one only by `0`/`o`, `1`/`l`/`i` or `_` is a look-alike and is
  refused.
- The reserve (`src/reserve.ts`, lists in `src/reserved/`): names nobody takes on the site or in the
  app, in five groups. A name is in one group only, and every look-alike spelling of it is reserved
  with it.

  | Group            | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
  | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `service`        | Words of the service (`help`, `solana`, `mia_demo`, …), and a name where `admin`, `helpdesk`, `lunko`, `moderator`, `noreply`, `official`, `security`, `support` or `verified` stands as a word of its own: a `_` part (`support_team`), with digits (`admin2`), or joined only to other service words or to `app`, `team`, `help`, `real`, `the`, `bot`… (`lunkoapp`, `realadmin`), in look-alike spelling too (`adm1n`). A longer word that only contains one is an ordinary name (`badminton`, `supporter`, `unofficial`, `olena_lunkova`). Our own services (`SERVICE_KEYS`) may claim theirs |
  | `crypto_finance` | Crypto and finance words, tickers and networks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
  | `common_words`   | Common English words of four letters or more                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
  | `places`         | Countries, world cities, Ukrainian cities in Latin letters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
  | `brands`         | Brand names: such a name goes only to the brand's own owner, after a check by hand, outside these routes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

  The lists never hold an ordinary first name; a test keeps it so. Each list is pinned by its count
  and digest in `test/reserve.test.ts`, so a list changes only on purpose.

- While the `.skr` hold lasts, a name equal to an existing `<name>.skr` goes only to the wallet that
  owns that `.skr` right now, on the site and in the app. The hold lasts until 30 days after the
  first wave (wave 1) opens; after that, such a name is reserved like any other. Until the date the
  first wave opens is known, `SKR_HOLD_UNTIL` stays unset and the hold does not end; then it is set
  to that date plus 30 days. The hold does not follow the reservation switch: with reservations
  off, `POST /names/check` still answers `held_for_skr` and `POST /names` `409 held_for_skr` without a
  `.skr` proof, while `POST /seeker/challenge` still issues challenges for `{ "kind": "device",
"publicKey" }` so the `.skr` owner can sign in with their wallet and claim `@name` in the app. A name
  reserved before such a `.skr` existed stays with its
  owner, and a key claiming again the name it already holds gets `200 already_yours` without the
  `.skr` check.
- When mainnet cannot be read for the `.skr` check (an error, or no answer within 5 s),
  `POST /names/check`, `POST /names` and `POST /reservations` answer `503 name_check_unavailable`
  with `retry-after: 60`: the app and the site say "try again in a minute", and Edge does not look
  the name up again before then. `POST /reservations` looks at the hold before it spends the
  proof-of-work and the key challenge, so such an answer costs the visitor none of them.
- One reservation per Name Key. Reserving is free.

### Founder numbers and waves

Every reservation gets the next number; a number is never reused, even after deletion. The first
10 000 are founders (`founder: true`). The expected wave: 1 — a verified Seeker or 3 invites;
2 — one invite; 3 — everyone else. Moving the name to the app opens when the person's wave is open
(`OPEN_WAVE`, 0 = none).

A reservation lasts 30 days from the moment Edge first saw its wave open (`moveBy` in the status
answer); one that was not moved by then lapses, like a deletion: the name is free again and its number
is not reused, nor is one taken by a reservation that failed (a gap in the numbers is fine). An invite
counts only when the invited reservation came from another network than the card's (another IPv4
/24 or IPv6 /48, compared by a keyed hash), and only while it exists: deleting it, or its lapse, takes
the invite back from the card that brought it. A name moved to the app keeps its reservation's
number as its founder number.

Known limitation: "another network" is a heuristic. Two friends behind one carrier's NAT (one IPv4
/24) bring each other no invite, and one person who reserves on Wi-Fi and again on mobile data brings
one to themself. Edge sees no more than the address, and keeps no more.

### Reservation proofs

Routes that act on a reservation take a `proof`:

| Kind          | Body                                                                                                                                           | Where it works                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Secret key    | `{ "kind": "key", "publicKey", "nonce", "signature" }`                                                                                         | everywhere but `backup_key`; the backup key of a passkey reservation counts as its Name Key          |
| Passkey       | `{ "kind": "passkey", "response": AuthenticationResponseJSON }`, the challenge from `POST /reservations/passkey/challenge` for the same action | everywhere; the only proof for `backup_key`                                                          |
| Session       | `{ "kind": "session", "token" }` from a status answer, valid 10 minutes                                                                        | `status`, `seeker_code`, `seeker`, `telegram`; never `delete`, `transfer_code` or `transfer_confirm` |
| One-time code | `{ "kind": "code", "code" }` from a QR                                                                                                         | `transfer` (transfer code, the app), `seeker` (Seeker code)                                          |

The secret key signs, over a challenge from `POST /auth/challenge`:

```
LUNKO reservation v1
action: <reserve|status|delete|transfer_code|seeker_code|seeker|transfer|transfer_confirm|telegram|backup_key>
handle: <name>                (only for reserve)
device: <device public key>   (only for transfer)
nonce: <nonce>
```

Known minor item, for a later version: the passkey proof for `backup_key` does not name the backup key
it sets, and a proof for `transfer_confirm` does not name the code or the answer. Putting another key,
code or answer under a proof takes someone who can already change the browser's request, and such a
party controls the page anyway.

Every challenge, passkey challenge and code works once, up to the instant it expires: Edge keeps what
was spent for 5 minutes past its expiry, by its own clock, so a proof replayed at that instant is
still refused. Passkey `response` is what
`@simplewebauthn/browser` `startAuthentication` returns. Passkey checks require user verification.
A code proves the Name Key that asked for it, and only while that key still holds the name: a code
that outlived its reservation moves nothing, not even a later reservation of the same name
(`404 no_reservation`).

Proof errors on every route that takes a `proof`: `400 invalid_proof` · `401 invalid_signature`,
`expired_nonce`, `passkey_failed`, `invalid_session`, `expired_session` · `404 no_reservation` (also a
passkey that holds none) · `409 nonce_used`, `code_used` · `410 code_expired` (also a code made for
another action).

### Routes

| Route                                  | Proof                                                    | Answer                                                              |
| -------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------- |
| `POST /names/check`                    | —                                                        | Is the name free?                                                   |
| `GET /reservations/pow`                | —                                                        | Proof-of-work challenge                                             |
| `POST /reservations/passkey/options`   | —                                                        | Options to create a passkey                                         |
| `POST /reservations/passkey/challenge` | —                                                        | Options to use a passkey for one action                             |
| `POST /reservations`                   | key or new passkey                                       | Reserve                                                             |
| `POST /reservations/status`            | any but code                                             | The reservation and a 10-minute session                             |
| `POST /reservations/delete`            | key or passkey, fresh                                    | Delete; the name is free at once                                    |
| `POST /reservations/backup-key`        | fresh passkey, plus the backup key's signature           | Add, replace or remove the backup Name Key of a passkey reservation |
| `POST /reservations/transfer-code`     | key or fresh passkey                                     | One-time QR code to move the name, 2 minutes                        |
| `POST /reservations/handoff`           | —                                                        | What became of the QR?                                              |
| `POST /reservations/transfer`          | key, passkey or transfer code, plus the device signature | Move the name to the device key (by code: once the page confirms)   |
| `POST /reservations/transfer/confirm`  | key or passkey                                           | The page confirms or declines the phone that scanned its QR         |
| `GET /cards/:code`                     | —                                                        | The public card that the person shares                              |

#### `POST /names/check`

Body `{ "handle" }`, at most 256 bytes; the name as typed (`@Dmytro` reads as `dmytro`).
`200 { "handle": "dmytro", "available": true }` or
`200 { "handle": "dmytro", "available": false, "reason": "taken" | "reserved" | "look_alike" | "held_for_skr" }`.
`taken` covers both reservations and app names. `reserved` comes with the name's `group` (see the
name rules), before the registry or mainnet is asked:
`200 { "handle": "b1tc0in", "available": false, "reason": "reserved", "group": "crypto_finance" }`. `400 invalid_handle` with
`"rule": "length" | "characters" | "start" | "double_underscore" | "end"`. While the `.skr` hold
lasts, a name that looks free is checked on Solana mainnet (cached 10 minutes per name); when mainnet
cannot be read the answer is `503 name_check_unavailable` with `retry-after: 60` — try again in a
minute. A name is never given out unchecked.

#### `GET /reservations/pow`

An ALTCHA v2 challenge (`PBKDF2/SHA-256`, signed by Edge, valid 10 minutes): the invisible bot check
and the proof of work, without cookies. The site solves it in the background with the ALTCHA widget
or `altcha-lib` and sends the payload (base64 JSON `{ challenge, solution }`) as `pow`.

#### `POST /reservations/passkey/options`

Body `{ "locale": "uk" | "en" }` (optional). `200 { "options": PublicKeyCredentialCreationOptionsJSON }`
for `@simplewebauthn/browser` `startRegistration`: relying party `lunko.app`, a discoverable
credential with user verification, the account label "LUNKO · Ключ імені" / "LUNKO · Name Key" — never
the @name. The challenge lives 2 minutes.

#### `POST /reservations/passkey/challenge`

Body `{ "action": "status" | "delete" | "transfer_code" | "seeker_code" | "seeker" | "transfer" |
"transfer_confirm" | "telegram" | "backup_key", "device": "<64 hex>" }` (`device` only and always for `transfer`).
`200 { "options": PublicKeyCredentialRequestOptionsJSON }` for `startAuthentication`; the challenge
works for that action (and device) only, once, for 2 minutes.

#### `POST /reservations`

```json
{
  "handle": "dmytro",
  "color": "lime",
  "referrer": "Ab3dE9xY",
  "pow": "<base64>",
  "key": { "kind": "key", "publicKey": "…", "nonce": "…", "signature": "…" },
  "skr": { "address": "…", "message": "…", "signature": "…" }
}
```

- `color`: a card colour, one of `COLORS` in `src/reservations.ts` — brand accents from the token
  file; `400 invalid_color` lists them. The database checks only the form of the name, so a new
  colour needs no migration.
- `referrer` (optional): the card code of the invite. An unknown code is ignored.
- `key`: the secret key's proof with `action: reserve`, or `{ "kind": "passkey", "response":
RegistrationResponseJSON }` from `startRegistration`.
- `skr`: only for a name with `held_for_skr` — a wallet sign-in from `POST /seeker/challenge` (a
  reservation route), asked for this name and this Name Key (`for.kind`: `key` with its public key,
  or `passkey` with the new passkey's credential id: run `startRegistration` first), by the wallet that
  owns `<name>.skr`. The address is checked and forgotten.

`201 { "handle", "memberNo", "founder", "color", "card": "<code>", "keyKind": "key" | "passkey", "wave" }`.

Errors: `400 invalid_handle` (with `rule`), `invalid_color`, `invalid_key`, `invalid_pow` ·
`401 invalid_signature`, `expired_nonce`, `passkey_failed`, `invalid_nonce` (a `.skr` sign-in asked
for another name or key) · `403 bot_check_failed`, `skr_not_owner` · `409 taken`, `reserved`,
`look_alike`, `held_for_skr`, `key_has_reservation` (also a key that is a reservation's backup key),
`nonce_used` · `429 limit_reached` (an address made its reservations of the day: an IPv6 /64,
which counts as one address, `RESERVATION_LIMIT_PER_DAY` (20); an IPv4 address
`RESERVATION_CAP_PER_DAY_V4` (300); any other address 20; each counted by a keyed hash that changes
every day, kept 7 days; `retry-after` says when the day ends, UTC). A refused reservation counts in no
bucket, and one that is not made gives its counts back. Nothing wider than an address ever refuses:
many people share one carrier address and its /24, and a whole provider cannot be counted as one
network (Vercel passes no autonomous-system number). Wider networks make the proof of work harder
instead. Past `RESERVATION_LIMIT_PER_DAY` reservations of the day from one IPv4 address,
`RESERVATION_RAMP_V4_24` (100) from its /24, `RESERVATION_RAMP_V6_56` (40) from an IPv6 /56,
`RESERVATION_RAMP_V6_48` (200) from an IPv6 /48, and `POW_RAMP_FROM` (5000) of the day in all, every
as many more again (`POW_RAMP_STEP` for the day) doubles the counter of a new `GET /reservations/pow`
challenge; the hardest of them counts, never their product, so the proof of work is at most ×16 in
all. The challenge carries its difficulty (signed, in
`parameters.data.work`); the proof of a challenge more than one doubling easier than the network now
needs answers `403 bot_check_failed` (ask for a new one). What this costs: 5 000 reservations a day from one
IPv6 /48 need at least 250 /64s and about 70 000 usual proofs of work (some 0.8 s each on one desktop
core), some 16 hours of one core (half of that for a sender who keeps fetching challenges from a
network one step lower, as the one doubling of slack lets them); 300 from one IPv4 address, about
3 800, an hour. A graphics card is many times faster than a core: the proof of work slows a flood
down, it does not stop one. At ×16 one proof takes up to some 25 s on a desktop core (9 600 tries) ·
`503 name_check_unavailable` (mainnet cannot be read for the `.skr` check: try again in a minute) ·
`503 try_again` (rare: ask again). `taken`, `reserved`, `look_alike` and `held_for_skr` come before
the proof-of-work and the key challenge are spent.

#### `POST /reservations/status`

Body `{ "proof": … }` (`action: status`). `200`:

```json
{
  "handle": "dmytro",
  "memberNo": 1234,
  "founder": true,
  "color": "lime",
  "card": "Ab3dE9xY",
  "keyKind": "passkey",
  "invites": 2,
  "wave": 2,
  "waveOpen": false,
  "moveBy": "…",
  "seeker": { "verified": true, "verifiedAt": "…" },
  "telegram": { "connected": false },
  "backupKey": false,
  "createdAt": "…",
  "session": { "token": "…", "expiresAt": "…" }
}
```

`session` is given only for a key or passkey proof. `backupKey`: a passkey reservation holds a
backup Name Key (always `false` for a secret Name Key); either key gets the same answer. `moveBy`:
when the reservation lapses if it is not moved (30 days after Edge first saw its wave open), `null`
until then. `waveOpen` stays `true` once the reservation's wave opened for it, even if invites it
had drop later. `404 no_reservation`: this key holds no reservation (it was moved to the app, deleted,
lapsed, or never made).

#### `POST /reservations/delete`

Body `{ "proof": … }` (`action: delete`): a fresh secret-key or passkey proof; a session answers
`400 invalid_proof`, so a page left open on a shared screen deletes nothing. `200 { "deleted": true }`.
The name is free at once; its number is not reused; a Seeker check, any pending codes and a waiting
Telegram chat go with it, and the invite it brought is taken back.

#### `POST /reservations/backup-key`

A passkey reservation may hold one **backup Name Key**: a secret key (Ed25519) that the page makes and
the person saves, for the day the passkey is out of reach. The backup key then answers for the
reservation as its Name Key, wherever a secret-key proof works: status, transfer code, moving the
name to the phone (confirming the QR, or directly), delete, Seeker, Telegram. Once the reservation is
moved, deleted or lapses, neither the passkey nor the backup key holds anything (`404
no_reservation`), and the backup key moves nothing a second time.

```json
{ "proof": { "kind": "passkey", "response": AuthenticationResponseJSON },
  "key": { "kind": "key", "publicKey": "<64 hex>", "nonce": "…", "signature": "<128 hex>" } }
```

- `proof`: a fresh passkey proof with `action: backup_key`. Only the passkey adds, replaces or
  removes the backup key: a session or a secret key (the backup key included) answers
  `400 invalid_proof`.
- `key`: the backup key signs `action: backup_key` (no `handle`, no `device`) over a fresh challenge
  from `POST /auth/challenge`. It replaces the backup key the reservation had, if any.
  `"key": null` removes it.

`200 { "backupKey": true }` (set or replaced) or `200 { "backupKey": false }` (removed). Edge keeps a
hash of the backup key's public key only (`n1_…`, as for a secret Name Key), never the key; it goes
with the reservation.

Errors: `400 invalid_proof`, `invalid_key`, `invalid_public_key`, `invalid_signature`, `invalid_nonce` ·
`401 invalid_signature`, `invalid_nonce`, `expired_nonce`, `passkey_failed` · `404 no_reservation` ·
`409 key_has_reservation` (this key holds a name itself, or is the backup key of another
reservation), `nonce_used`. The backup key's signature is checked first: a key that does not check
out spends no passkey answer.

#### `POST /reservations/transfer-code`

Body `{ "proof": … }` (`action: transfer_code`; a session is not enough). `201`:
`{ "code": "<22 characters>", "url": "https://lunko.app/move#<code>", "expiresAt": "…", "watch": "<id>" }`.
The QR shows `url`; the app reads the code after `#`. `409 wave_not_open`.

#### `POST /reservations/handoff`

Body `{ "watch" }`, at most 256 bytes. `404 not_found` for a watch token Edge does not know (or no
longer keeps).
`200 { "state": "waiting" | "confirm" | "used" | "declined" | "expired", "usedAt": "…",
"device": "<8 hex>", "expiresAt": "…" }` — for the page that shows a QR (or a Telegram link).
`waiting`: nobody scanned it yet; `confirm`: a phone scanned it and the page should ask "Is this your
phone?" with `device`; `used`, `declined`, `expired` are final. `device` is the first 8 hex
characters of SHA-256 of the device public key that scanned the code. Kept 10 minutes after the code
expires; then `404 not_found`.

#### `POST /reservations/transfer`

```json
{
  "proof": { "kind": "code", "code": "…" },
  "device": { "publicKey": "<64 hex>", "nonce": "<from /auth/challenge>", "signature": "<128 hex>" }
}
```

The device key signs `LUNKO name transfer v1\nnonce: <nonce>`.

- With a transfer code (the app, after scanning the page's QR): the first scan ties the code to this
  device and answers `202 { "status": "waiting_confirmation", "handle", "device": "<8 hex>",
"expiresAt" }`; the page has 2 minutes from the scan to confirm. The app asks again with the same
  body and a fresh challenge every few seconds: `202` while the page decides, `200 { "handle",
"memberNo", "founder", "status": "transferred" }` once it confirmed, `409 code_declined` if it
  declined, `410 code_expired` when the 2 minutes pass. Only the device that scanned hears the
  outcome; another device gets `409 code_used`.
- With the Name Key itself (a secret key or a passkey on this phone): the proof signs the same nonce
  with `action: transfer` and `device: <device public key>`, and the name moves at once: `200` as
  above.

From then on the name belongs to the device key, and the Name Key, the passkey and any code open
nothing.

Errors: `404 no_reservation` · `409 key_has_name` (the device already has a name; the code stays
usable for another phone), `wave_not_open`, `code_used`, `code_declined`, `nonce_used` ·
`410 code_expired` · `401` as above.

#### `POST /reservations/transfer/confirm`

```json
{ "proof": …, "watch": "<id from the transfer code>", "accept": true }
```

The page with the Name Key (a fresh proof `key` or `passkey`, `action: transfer_confirm`; a session
left open on a screen is not enough: `400 invalid_proof`) answers the phone that scanned its QR. `accept: true` moves the name: `200 { "status": "transferred",
"handle", "memberNo", "founder", "device" }`; `accept: false` declines, and the code is spent:
`200 { "status": "declined", "device" }`. A phone that joined another account after it scanned
(«Devices and the recovery key») gets nothing: `409 key_has_name`, and the name stays.

Errors: `400 invalid_accept`, `invalid_watch`, `invalid_proof` · `404 not_found` (no such code for this key),
`no_reservation` · `409 not_scanned`, `code_used`, `key_has_name`, `wave_not_open` ·
`410 code_expired` · `401` as above.

#### `GET /cards/:code`

`200 { "handle", "color", "memberNo", "founder" }` — public: the person shares this card, and it is
also the invite link `lunko.app/c/<code>`. `404 no_card`. The card holds no key.

## Seeker verification

"Verify Seeker" is a wallet signature, not a transfer. Edge checks on Solana mainnet that the wallet
holds a Seeker Genesis Token and reads its `.skr` name. It stores only the fact and time of the
check and a keyed hash of the Genesis Token, so that one token gives wave 1 to one reservation,
ever: the hash stays when the reservation moves to the app, is deleted or lapses, until 30 days after
the last wave opened. A reservation that holds a token checks again with it and spends no other. It
never stores the wallet address or the `.skr` name. A verified Seeker opens the first wave.

| Route                    | Proof                                                         | Answer                                          |
| ------------------------ | ------------------------------------------------------------- | ----------------------------------------------- |
| `POST /seeker/challenge` | —                                                             | Wallet sign-in fields, valid 10 minutes         |
| `POST /seeker/verify`    | key, passkey, session or Seeker code, plus the wallet sign-in | Verify                                          |
| `POST /seeker/code`      | key, passkey or session                                       | One-time code for the Seeker browser, 2 minutes |

#### `POST /seeker/challenge`

Body: the name and the key the sign-in is for.

```json
{ "handle": "dmytro", "for": { "kind": "key", "publicKey": "<64 hex>" } }
```

`for` is one of `{ "kind": "key", "publicKey" }` (a secret Name Key, or the backup key of a passkey
reservation), `{ "kind": "passkey", "id":
"<credential id>" }`, `{ "kind": "session", "token" }` or `{ "kind": "code", "code" }` (a Seeker code;
these two take the name from the reservation, `handle` is not needed), and in the app
`{ "kind": "device", "publicKey" }`. `200` with the same fields as `POST /wallet/challenge`
(`domain`, `statement`, `uri`, `version`, `chainId: solana:mainnet`, `nonce`, `issuedAt`,
`expirationTime`) and the statement "Verify Seeker for @dmytro on LUNKO. This is a signature, not a
transfer." The sign-in counts only for that name and that key: used for another, it answers
`401 invalid_nonce`. `400 invalid_for`, `invalid_handle`.

#### `POST /seeker/verify`

Body `{ "proof": …, "wallet": { "address", "message", "signature" } }` (`action: seeker`).

- `200 { "seeker": true, "verifiedAt", "wave": 1, "skr": { "name": "dmytro", "matchesHandle": true } }`
  (`skr` is `null` when the wallet has no `.skr`);
- `200 { "seeker": false, "reason": "no_token" }` — no Genesis Token on this wallet; nothing is stored
  and a Seeker code stays valid for another wallet;
- `409 token_in_use` — this Genesis Token already gave wave 1 to a reservation (this one excepted),
  even one that has since moved, been deleted or lapsed; `409 nonce_used`,
  `code_used`; `410 code_expired`; `401 invalid_sign_in`, `invalid_signature`, `invalid_nonce`,
  `expired_nonce`; `404 no_reservation`.

#### `POST /seeker/code`

For the computer: body `{ "proof": … }` (`action: seeker_code`). `201 { "code", "url":
"https://lunko.app/seeker#<code>", "expiresAt", "watch" }`. The Seeker's browser opens `url`, the page
asks the device wallet to sign and calls `POST /seeker/verify` with `{ "kind": "code", "code" }`.
The computer page follows `POST /reservations/handoff`.

Accounts in the app keep their own flow: `POST /wallet/seeker-badge` and `POST /names/seeker`
(below), checked again at every display.

## Telegram

The bot of one message: a person who reserved a name may ask the bot to write once, when their wave
opens. A conversation with the bot is a conversation with the LUNKO server, and every text of the bot
says so; it never asks for a seed phrase, a password or money. The bot works only while Edge has
`TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET`; without them `POST /telegram/link` answers
`503 telegram_not_ready` (the page says "not yet"), the webhook route does not exist, and Edge starts
as usual.

| Route                    | Proof                    | Answer                                                |
| ------------------------ | ------------------------ | ----------------------------------------------------- |
| `POST /telegram/link`    | key, passkey or session  | A `t.me` start link with a one-time code              |
| `POST /telegram/unlink`  | key, passkey or session  | Forget the chat                                       |
| `POST /telegram/webhook` | Telegram's secret header | Telegram's updates; the reply goes back in the answer |

Stored: the chat id, the language and what the person agreed to by pressing Start, until the one
message goes out, `/stop`, unlink, or the reservation is deleted, lapses or moves to the app —
whichever comes first. Never the name or the key in a link, never a message the person writes.

#### `POST /telegram/link`

Body `{ "proof": …, "locale": "uk" | "en" }` (`action: telegram`; the language of the bot's
messages). `201 { "url": "https://t.me/LunkoApp_bot?start=<code>", "expiresAt", "watch" }`: the link
holds a one-time code only (30 minutes), never the name or the key. The page can follow
`POST /reservations/handoff` (`used` once the person pressed Start). `503 telegram_not_ready`
comes before the proof is spent. A new link replaces the chat linked before.

#### `POST /telegram/unlink`

Body `{ "proof": … }` (`action: telegram`). `200 { "connected": false }`. The status answer shows
`telegram.connected`.

#### `POST /telegram/webhook`

For Telegram only: Edge checks the header `X-Telegram-Bot-Api-Secret-Token` against
`TELEGRAM_WEBHOOK_SECRET` (`401` otherwise) and reads private chats with text only.
`/start <code>` links the chat to the reservation of that code (once; a used or expired code gets the
"ask the page for a new link" text), `/stop` forgets the chat, anything else gets a short help text.
Replies go back as the answer (`{ "method": "sendMessage", "chat_id", "text" }`), so a reply needs no
outgoing call.

#### The one message and the sweep

`GET /cron/sweep`, with `Authorization: Bearer <CRON_SECRET>` (`401` otherwise), runs the sweep in
three parts, each on its own, in this order: the reports past their 30 days (in batches of 500, up to
5 000 a run), the name holds whose term passed (see «Account deletion and reports»), then the
reservations:

1. marks when each wave first opened, and when Edge first saw each reservation's wave open (the
   start of its 30 days), in batches of 1 000, up to 20 000 a run;
2. lets up to 200 reservations a run that were not moved within their 30 days lapse; a lapse takes
   only a reservation whose wave still opened before the term, never a newer one of the same key;
3. sends the one message to every chat whose wave is open (a wave once opened for a reservation
   stays open), then forgets the chat, up to 400 a run and within 20 s of the run's start, the time
   checked before every send. A send is claimed before it goes out, so two sweeps never send it
   twice, and a new link of the chat keeps the claim; a chat that blocked the bot is forgotten; a send
   that may have gone out (no answer in time, a lost connection, a `5xx`) counts as sent (`unsure`)
   and is never repeated; one that surely did not (no connection made, another `4xx`) counts one try,
   and the chat is dropped after 5. After either, the run stops sending (`stopped`): Telegram may be
   down, and the rest wait for the next sweep, unclaimed, no try counted. When Telegram asks to slow
   down (`429`) or refuses the bot itself (`401`, `404`: a wrong or revoked token), the run stops as
   well and nobody's try counts (`paused`);
4. 30 days after the last wave opened, forgets the Genesis Token hashes and the network hashes
   (`purged`).

`200 { "opened", "lapsed", "purged", "telegram": { "sent", "gone", "unsure", "retried", "dropped",
"paused", "stopped" }, "holds": { "ended" }, "reports": { "removed" } }`. A part that fails leaves the
others to run: the answer is then `500 sweep_failed` with the same counts (the failed part counts
nothing) and `failed`, the parts that failed; the log names them. On Vercel, Vercel Schedules call it (`EDGE_SWEEP_SCHEDULE` at build time, every 5 minutes
by default; the LUNKO team is on the Pro plan, which allows it: on a once-a-day plan one run would
still open 20 000, lapse 200 and send 400); `npm run dev`/`dev:reservations` run the same sweep in
the process, at start and every minute.

#### Setting up the bot

After the deploy, with the token and the secret in `.env` (the same pair as in the deployment):

```sh
npm run telegram:setup -- https://<edge host>/telegram/webhook              # webhook, /stop, check the descriptions
npm run telegram:setup -- https://<edge host>/telegram/webhook --profile    # the same, and write our descriptions
```

It points the bot at Edge (messages only, with the secret) and sets the one command, `/stop`, in
English and Ukrainian. The descriptions published in BotFather stay as they are: it reads them and
reports `failed … · does not name our server` when one does not say that a conversation with the bot
is a conversation with the LUNKO server. `--profile` replaces them with ours (`TELEGRAM_PROFILE` in
`src/telegram.ts`), in English and Ukrainian. It prints `ok` or `failed` per step, never the token,
the secret or the texts.

## Swap

Swaps of any Solana token and buying or selling tokenized stocks go through DFlow. Edge adds the key
and returns the transaction for the person's wallet to sign; it never signs and never holds funds.
A swap is public on Solana like any transfer: no field or text of these answers calls it private.
Edge reads at most 2 MiB of a DFlow answer, and 64 KiB of a sent order's answer or of a refusal: a larger
one is `502 upstream_unavailable`.

| Route                     | What                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /swap/equities`      | Tokenized stocks that can be traded: `{ "data": [{ "ticker", "mint", "provider" }], "asOf" }`, cached 1 hour. One ticker can have one mint per provider |
| `POST /swap/order`        | Price, fees and the transaction to sign                                                                                                                 |
| `POST /swap/submit`       | Send a signed stock transaction when the order requires the provider's endpoint                                                                         |
| `POST /swap/order-status` | State of an asynchronous stock order                                                                                                                    |

A wallet address or a transaction signature travels only in a request body, never in a path or a
query: hosting logs keep paths and queries next to client addresses. The `GET` forms of these
routes answer `405`.

#### `POST /swap/order`

Body (JSON, at most 1 KB):

| Field                     | Values                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------- |
| `inputMint`, `outputMint` | Solana mints, different. Stocks trade against USDC                                    |
| `amount`                  | Input amount in the token's smallest units, an integer string                         |
| `userPublicKey`           | The person's wallet, optional. Without it the answer has the price and no transaction |
| `slippageBps`             | `"auto"` (default) or an integer 1–5000                                               |
| `transactionVersion`      | `"v0"` (default) or `"v1"`                                                            |

Edge also sets: automatic priority fee, compute limit from simulation, sandwich protection, RFQ
for stocks; no platform fee.

`200 { "data": <DFlow order answer>, "execution": "sync" | "async", "submit": "edge" | "rpc",
"stock": { "ticker", "provider" } | null, "asOf" }`.

- `execution: async` — a stock buy settles in two steps: the screen says "Pending" until
  `POST /swap/order-status` reports a final status (`closed` with its `outcome`, `failed` or
  `expired`); it cannot be cancelled.
- `submit: edge` — send the signed transaction to `POST /swap/submit`; `rpc` — to
  `POST /rpc/mainnet` (`sendTransaction`).
- A stock transaction is signed partially by the wallet; the market maker adds its signature.

Errors: `400 invalid_request` · `422 order_rejected` with `reason` (a short code such as
`route_not_found`; never the provider's text) · `422 stocks_unavailable_here` for a stock buy or sell
with a wallet from a place where stocks are not traded («Where stocks are traded») · `503
upstream_unavailable` for any order with a wallet from a listed or unknown place while the stock list
cannot be read (a new instance with the provider down), swaps of ordinary tokens included · `502`/`503`
as above.

#### `POST /swap/submit`

Body `{ "transaction": "<base64 signed transaction>" }` (at most 8 KB).

- `200 { "signature": "<base58>" }` — accepted, not yet confirmed: follow it with `POST /swap/order-status`.
- `422 submit_rejected` with `reason` — only for the refusals the provider documents:
  `invalid_transaction` (`-32602`), `invalid_signatures` (`-32003`), or a rejection (`-32002`) with
  its reason: `quote_expired`, `quote_unknown`, `quote_already_used`, `terms_mismatch`,
  `transaction_not_allowed`, `simulation_failed`, `declined`, `blockhash_expired` (quote again), or
  `rejected` for any other. A new order may be signed.
- `202 { "signature": null, "outcome": "unknown" }` — any other answer: no answer in time, no
  connection, a `5xx`, "failed to confirm" (`-32000`), an internal error, an error without a code or
  with one Edge does not know, a reason under any code but `-32002`, or a `200` nobody can read. The
  transaction may still land until its blockhash expires: the screen says "Pending", never "Failed"
  or "Try again", and checks the order status; it does not ask the wallet to sign again before the
  order is known to have failed.
- `502`/`503 upstream_unavailable` — the provider refused the HTTP request with a `4xx` (`503` for
  `429`). That is all Edge knows: the same signed transaction may be sent again, and a new
  signature waits as after a `202`.
- `400 invalid_transaction`.
- `422 stocks_unavailable_here` — sent from a place where stocks are not traded («Where stocks are
  traded»); nothing goes to the provider. Only stock orders come here.

#### Where stocks are traded

Tokenized stocks are neither bought nor sold from the United States with its territories (American
Samoa, Guam, the Northern Mariana Islands, Puerto Rico, the outlying islands, the US Virgin Islands), the
United Kingdom, Cuba, Iran, North Korea, Syria, Russia and Belarus. The swap provider asks for the United
States; the rest is LUNKO's own list. An address tells a region, not a town, so LUNKO also closes a whole
region of Ukraine where most of its people live under occupation: Crimea, Sevastopol, Donetsk and
Luhansk. A region whose main city is free stays open. This is our rule, not a list of every occupied
place. The lists are in `src/geo.ts`.

- Edge reads the country and the first-level region of the client's address from Vercel's network
  (`x-vercel-ip-country`, `x-vercel-ip-country-region`), and only on Vercel: anywhere else a client could
  write those headers itself. Off Vercel the country is `DEV_COUNTRY`, which production refuses at start.
- A stock is any valid mint in the swap provider's stock list, the one bought or the one sold, also an
  entry `GET /swap/equities` does not show (one without a readable ticker or provider). The list is read
  again every hour, and its last good copy serves up to a day while the provider gives no new one; a stock
  the provider lists for the first time is known within the hour, and one it stops listing stays a stock
  for a day. A read that fails (no answer, an error, or a list without a single mint) is remembered for a
  minute: until then the copy serves, or the order waits, without asking the provider again. The full
  `/health` report counts the failed reads and the time of the last good one (`swap.stockList`).
- A country that cannot be read (no header, `XX`, `ZZ`) trades no stocks. A known country without a
  region header counts by the country. In a country with closed regions, a region header that cannot be
  read (two values joined, such as `43, 30`) counts as an unknown place.
- `POST /swap/order` with `userPublicKey` (the answer carries a transaction to sign) and `POST /swap/submit`
  answer `422 { "error": "stocks_unavailable_here", "reason": "no_route", "place": "listed" | "unknown" }`
  before asking the provider. `reason: no_route` lets an app that does not know the code yet show its
  sentence for a pair without a route; an app that knows it says that buying and selling stocks is not
  available where the person is, and that prices stay open.
- Prices, charts, the stock list, a quote without a wallet and the status of an order already made stay
  open everywhere, and so do swaps of ordinary tokens while the stock list can be read. While it cannot
  (a new instance with the provider down), any order with a wallet from a listed or unknown place answers
  `503 upstream_unavailable`, swaps of ordinary tokens included: Edge cannot tell a stock from a token then.
- The full `/health` report shows how the instance read the asking request (`geo: { header: "trusted" |
"not_trusted", country, region }`).

#### `POST /swap/order-status`

Body (JSON, at most 512 bytes):

| Field                     | Values                                                                                                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `signature`               | The order's transaction signature                                                                                                                                                |
| `inputMint`, `outputMint` | The order's two mints, as sent to `POST /swap/order`. Only entries in them are summed; Edge does not send them on                                                                |
| `inAmount`                | The order's input in the token's smallest units, an integer string: the `amount` sent to `POST /swap/order`. Edge checks the outcome against it and does not send it on          |
| `lastValidBlockHeight`    | Optional: the block height after which the swap can no longer go through; not lower than the height from the order. Without it the provider never answers `pending` or `expired` |

`404 no_order` when the provider knows no such order.

`200 { "data": { "status", "inAmount", "outAmount", "fills", "reverts", "received", "returned", "outcome" } }`:

| Field                   | Meaning                                                                                                                                                                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`                | `pending` · `expired` · `failed` · `open` · `pendingClose` · `closed`; `expired`, `failed` and `closed` are final. `unknown` when the provider answers a status Edge does not know: the other fields are `null` or `[]`, nothing is claimed, and the screen says to check again later |
| `inAmount`, `outAmount` | The provider's totals filled so far, integer strings in the smallest units of the input and output tokens                                                                                                                                                                             |
| `fills`                 | `[{ "signature", "inputMint", "inAmount", "outputMint", "outAmount" }]`, one per fill transaction that moved something, amounts including fees. Entries of zero are left out                                                                                                          |
| `reverts`               | `[{ "signature", "mint", "amount" }]`, one per transaction that returned input to the person. Entries of zero are left out                                                                                                                                                            |
| `received`, `returned`  | What the screen shows: the sum of `fills[].outAmount` of the fills from `inputMint` into `outputMint`, and the sum of `reverts[].amount` of the reverts in `inputMint`. An entry in another token is listed and never added in                                                        |
| `outcome`               | Only once the status is final, from the sums: `filled` (the whole `inAmount` filled), `filled_partly` (part filled, the rest came back), `returned` (nothing filled, all of it came back) or `mismatch`. `null` before that, and for `failed` or `expired` when nothing moved         |

`mismatch` means the numbers do not add up: the provider's totals differ from the sums of the
entries, a fill moved one side only, an entry is in a token that is not the order's, filled and
returned input do not make `inAmount`, or a `failed` or `expired` order moved something. The screen
then shows the transactions and no result. `failed`:
the network fee was paid and nothing else moved; `expired`: nothing was executed. A provider answer
that does not read field by field gives `502 upstream_unavailable`: Edge never guesses what the person
received.

These rules are checked against a fake provider built from the documented answer, not yet against a
real one: the answer to the first real order becomes a test fixture, and the rules follow it.

## @name ↔ inbox

A person's chats reach their XMTP inbox; their @name lives in this registry. Edge links the two only
when one phone proves both: its device key, which holds the name, and its messaging identity key, from
whose address XMTP derives the inbox. Edge never takes an inbox on the client's word: it recovers the
address from the identity signature and derives the inbox itself, `sha256(lowercase(address) + "0")`,
as XMTP does for an identity with nonce 0. It answers only "is this inbox @name's?", and only to an
account: never "whose is this inbox?", never a list. An inbox never sits in a path, a query or a log.

| Rule                           | How                                                                                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One binding per name           | The binding belongs to the account that holds the name; a new inbox replaces the old one (a reinstall)                                                                                |
| One name per inbox             | An inbox another account holds answers `409 inbox_taken`                                                                                                                              |
| Only the name's owner binds    | Both signed texts carry the name Edge finds for the device key, never one the request names                                                                                           |
| A challenge binds once         | `409 nonce_used` on its second use; a challenge lives 120 s                                                                                                                           |
| Checks are counted per account | 30 a minute and 300 a day from the account's first check (`INBOX_CHECKS_PER_MINUTE`, `INBOX_CHECKS_PER_DAY` in `src/app.ts`), in memory per instance, on top of the per-address limit |
| The binding goes with its name | `on delete cascade` from `edge.names`; Edge itself never deletes a binding                                                                                                            |

#### `POST /inbox/bind`

Body at most 2 KB:

```json
{
  "publicKey": "<device key, 64 hex>",
  "nonce": "<from POST /auth/challenge>",
  "signature": "<the device key's Ed25519 signature over TEXT>",
  "inboxId": "<64 lowercase hex>",
  "identitySignature": "<the identity key's EIP-191 signature over TEXT>"
}
```

`TEXT`, built by the app and again by Edge with the name the device key holds:

```text
LUNKO inbox bind v1
handle: <the account's @name: lowercase, without @>
inbox: <inboxId>
nonce: <nonce>
```

`200 { "handle", "inboxId", "boundAt" }`; the same inbox bound again keeps its `boundAt`. Checked in
this order: `400`/`401 invalid_nonce` or `401 expired_nonce`; `400 invalid_public_key`;
`400 invalid_inbox`; `403 no_name`; `400`/`401 invalid_signature` (the device key); `400
invalid_identity_signature` (not 65 bytes of lowercase hex, or `v` not 27, 28, 0 or 1); `401
invalid_identity_signature` (no key signs this text so, or a high `s`); `400 inbox_not_yours` (the key
that signed derives another inbox); `409 nonce_used`; `409 inbox_taken`.

#### `POST /names/inbox`

Body at most 1 KB: `{ "handle", "inboxId", "publicKey", "nonce", "signature" }`; the name as typed
(`@Yulia_B` reads as `yulia_b`), and the device key signing

```text
LUNKO inbox check v1
handle: <the @name asked about: lowercase, without @>
inbox: <inboxId>
nonce: <nonce>
```

A check does not spend its challenge: one challenge serves several checks in its 120 s. The key holds a
@name or is a service key. `200 { "handle", "bound": true | false }`: `false` alike when the name does
not exist and when its inbox is another. `400 invalid_handle`, `400 invalid_inbox`, the device proof's
`400`/`401`, `403 no_name`, `429 rate_limited` with `retry-after` (the account's limit, then the
address's).

## Search by @name

A person can be found by their exact @name only if they turned on «Findable by handle» themselves; every
account starts with it off. Whoever knows the exact @name can then write to them: the first message lands in
their Requests. Edge answers a search with the person's inbox and nothing else: no display name (Edge never
has one), no avatar, badge or wallet. There is no directory, no prefix, no look-alike and no suggestion.
Whether a name is taken shows anyway when a person picks their own; a search adds only the inbox of those who
allowed it.

| Rule                        | How                                                                                                                                                                                                                                             |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The switch is the account's | A row of `edge.findable` keyed by the account (its key subject), not by the name: it follows the person, and goes with the name (`on delete cascade`)                                                                                           |
| Only people search          | A device key that holds a @name and has its inbox bound; service keys get no way around it (`403 no_name`, `403 no_inbox`)                                                                                                                      |
| One answer for not found    | `200 {handle, inboxId: null}` with the same status, headers and body for a name that does not exist, search off, a deleted account, a held or reserved name, a reservation not moved to the app, an inbox not bound: one query answers them all |
| The name stays out of logs  | Only in the JSON body: a path with a name is no route (`404`, logged `unmatched`), a query is refused (`400 query_not_allowed`); Edge logs `METHOD route status ms` and never the name                                                          |
| The database never logs it  | The search runs in a transaction with `statement_timeout = 3s`, below the 10 s past which `auto_explain` logs a query with its parameters; the count and the search are separate queries, so none holds both who searched and whom              |
| Counted, never recorded     | 10 a minute per account in memory (`NAME_FINDS_PER_MINUTE` in `src/app.ts`), then a UTC day in `edge.reservation_limits` under keyed hashes: the account (`name_find_account`) and its networks (`name_find`), all or none                      |

The account's daily limit, first that applies: shows the Seeker badge, 40 (`NAME_FIND_SEEKER_PER_DAY`); its
@name is younger than a day, 5 (`NAME_FIND_NEW_PER_DAY`); otherwise 20 (`NAME_FIND_PER_DAY`). Every account
together from one address, 200, and from its wider network, 1 000 (see «Limits»). Past the account's limit:
`429 rate_limited`; past a network's: `429 network_limited`, which the app words on its own, since a mobile
carrier puts many people behind one address. Both carry `retry-after` until midnight UTC; a minute refused
counts nothing for the day, and a network refused counts nothing for the account.

#### `POST /names/findable`

Body at most 512 bytes, only these fields; `findable` is `true`, `false`, or left out to read the switch:

```json
{ "findable": true, "publicKey": "<device key, 64 hex>", "nonce": "<from POST /auth/challenge>", "signature": "<hex>" }
```

The device key signs `LUNKO findable v1\nfindable: <on|off|read>\nnonce: <nonce>`. Answer `200 {"findable": true}`
with the state now. `400 bad_findable` for any other value, `400 unknown_field`, `400 query_not_allowed`,
`401` for a bad signature or challenge, `409 nonce_used` on a challenge's second use, `403 no_name`.

#### `POST /names/find`

Body at most 512 bytes (`413` past it), only these fields:

```json
{
  "handle": "<@name, with or without @, any case>",
  "publicKey": "<device key>",
  "nonce": "<challenge>",
  "signature": "<hex>"
}
```

The device key signs `LUNKO name find v1\nhandle: <the name trimmed, without @, lowercase>\nnonce: <nonce>`.
Order of checks: the name's form (`400 invalid_handle`), the signature, the challenge (spent here, `409
nonce_used`), `403 no_name`, `403 no_inbox`, the minute, the day, then the one query. Answer
`200 {"handle": "<the name>", "inboxId": "<64 hex>" | null}`.

## Account deletion and reports

A person deletes their account from the app, and
reports a person from a chat. Chats are end-to-end encrypted: Edge never reads them, and a report holds
only what the person who reports chose on their own phone.

#### `POST /account/delete`

Body at most 1 KB: `{ "handle", "publicKey", "nonce", "signature" }`, the device key signing

```text
LUNKO account delete v1
handle: <the key's own @name: lowercase, without @>
nonce: <nonce>
```

Edge deletes, in one transaction, the @name of that key, its inbox binding and its bound wallet, and
holds the name's look-alike form (its skeleton, see «Name rules») from every claim and reservation until
`NAME_HOLD_MS` passes: a
claim of the name or of a look-alike answers `409 taken` meanwhile, the same key's too. The sweep ends
the hold afterwards. Only the name signed goes, never another the key may hold by then. The challenge
works once. `200 { "deleted": true }`, also for a key that holds no name (asked again with a new
challenge, it is harmless); `409 not_your_name` when the key holds another @name; `409 nonce_used`; the
device proof's `400`/`401`. The log names the route only, never the name.

#### `POST /reports`

Body at most 65 KB: `{ "report", "publicKey", "nonce", "signature" }`. `report` is a JSON text, at most
32 KB in UTF-8 (`REPORT_MAX_BYTES`, one budget with the app, whose builder cuts the marked messages to
fit it), read strictly (an unknown field is refused):

```json
{
  "v": 1,
  "inboxId": "<64 hex>",
  "conversationId": "<16–128 hex>",
  "reason": "spam | scam | abuse | other",
  "messages": [{ "id": "<16–128 hex>", "sentAt": "<ISO time>", "author": "reported | reporter", "text": "<1–4000>" }]
}
```

At most 20 messages, each id once, none sent more than a day ahead of Edge's clock, no text with U+0000
or half of a surrogate pair (the database keeps the messages as jsonb, which holds neither; the app
replaces both with U+FFFD before the person sees the report). The device key signs the digest of the
text exactly as sent, so the text Edge keeps is the one the person saw:

```text
LUNKO report v1
inbox: <inboxId>
sha256: <hex SHA-256 of the report text, UTF-8>
nonce: <nonce>
```

Edge adds one fact of its own, in the statement that stores the report: the @name bound to that inbox
then (`edge.inboxes`), so it never answers whose an inbox is. `201 { "received": true }` whoever
the inbox belongs to. The challenge works once. The limits are counted from the reports Edge keeps, in
the transaction that stores the report, so every instance counts the same: one report of an inbox from one
account in 24 hours, 20 reports from one account in 24 hours, 1 000 from everyone together. A client
network counts its reports a UTC day too, whichever accounts send them: 40 from an address, 120 from its
wider network (see «Limits»). Refusals: `400 invalid_report` (with the field; the inbox too), `400
own_inbox`, `403 no_name` (the key holds no @name), `409 nonce_used`, `409 already_reported` (this
account reported this inbox in the last 24 hours: after a lost answer, the same report again), `429
rate_limited` (20 from this account, or the network's day), `503 reports_busy` (1 000 from everyone), the
last three with `retry-after`; the device proof's `400`/`401`.
A report is kept 30 days (`REPORT_KEEP_MS`), also when either account is
deleted sooner, then the sweep removes it. The log never holds a report's text, reason, name or inbox.

## Operator panel

`https://lunko.app/admin/` shows the operator how reservations, names and traffic go. It only reads: no
route here changes a reservation, a name or a setting. The routes exist only while `ADMIN_WALLETS`
names at least one wallet; otherwise every `/admin/*` path answers `404 not_found`, its preflight too.

Sign-in is a wallet signature (SIWS), as for the app's wallet binding: `POST /admin/challenge` gives the
fields, the wallet signs the text, `POST /admin/session` checks it and gives a session token for 30
minutes. The token is stateless (an HMAC with `AUTH_CHALLENGE_SECRET` and its own label) and carries the
wallet's address. Every call checks again that the address is still in `ADMIN_WALLETS`: taking an
address out ends its sessions at the next call. Every answer carries `cache-control: no-store`; a body
is at most 4 KB; the per-address limit, `CORS_ORIGINS` and the log rule apply as on every route.

| Route                   | Body                                                  | Answer                                                                                                                                                                                                                                                                             |
| ----------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /admin/challenge` | none (`{}` is fine)                                   | The SIWS fields, as from `POST /wallet/challenge`: statement `Sign in to the LUNKO operator panel. This is a signature, not a transfer.`, `uri` the origin of `WALLET_SIGN_IN_URI` with `/admin/` (`https://lunko.app/admin/`), a nonce that works once within 10 minutes          |
| `POST /admin/session`   | `{ "wallet": { "address", "message", "signature" } }` | `200 { "token", "expiresAt" }`. `400 invalid_address`, `invalid_sign_in`, `invalid_nonce`; `401 invalid_sign_in`, `invalid_signature`, `invalid_nonce`, `expired_nonce`; `409 nonce_used`; `403 not_admin` for a wallet outside `ADMIN_WALLETS`, whose nonce is spent all the same |
| `POST /admin/overview`  | `{ "token" }`                                         | The figures (Overview below)                                                                                                                                                                                                                                                       |
| `POST /admin/names`     | `{ "token", "q"?, "cursor"?, "limit"? }`              | The names, newest first (Names below)                                                                                                                                                                                                                                              |
| `POST /admin/traffic`   | `{ "token", "days": 1 \| 7 \| 30 \| 90 }`             | The site's traffic (Traffic below)                                                                                                                                                                                                                                                 |
| `POST /admin/reports`   | `{ "token", "cursor"?, "limit"? }`                    | The reports, newest first (Reports below)                                                                                                                                                                                                                                          |

A token that is missing, malformed or not made by this Edge answers `401 invalid_session`, an old one
`401 expired_session`, one whose wallet has left `ADMIN_WALLETS` `403 not_admin`.

### Overview

Each figure counts what the database holds at `asOf`; a day is a UTC day. A reservation that was
deleted or lapsed leaves nothing behind, so it counts nowhere.

```json
{
  "asOf": "2026-12-08T12:00:00.000Z",
  "switches": { "reservations": "on", "openWave": 0 },
  "waves": [{ "wave": 1, "openedAt": "2026-12-20T00:00:00.000Z" }],
  "reservations": {
    "active": 120,
    "today": 14,
    "last7d": 96,
    "founders": 131,
    "highestNumber": 140,
    "byWave": { "1": 8, "2": 30, "3": 82 },
    "seekerVerified": 6,
    "telegramWaiting": 40,
    "invitesCounted": 51,
    "movedToApp": 11
  },
  "names": { "total": 150, "app": 30 },
  "inboxes": 25,
  "walletsLinked": 9,
  "daily": [{ "day": "2026-11-09", "reservations": 0, "appNames": 0 }]
}
```

| Field                          | What it counts                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `switches`                     | `RESERVATIONS` (`on` or `off`) and `OPEN_WAVE` as this instance read them                                                                                                            |
| `waves`                        | Each wave Edge has seen open and when it first did, by wave; empty before the first                                                                                                  |
| `reservations.active`          | Reservations on the site, not moved to the app                                                                                                                                       |
| `reservations.today`, `last7d` | Reservations made today, and in the 7 days up to today, that are still held: on the site or moved to the app                                                                         |
| `reservations.founders`        | Founder numbers (1–10 000) still held: by reservations on the site and by names that moved with theirs                                                                               |
| `reservations.highestNumber`   | The highest member number still held, `null` before the first. Not the last number given out: a deleted reservation's number is not kept anywhere, and a number is never given twice |
| `reservations.byWave`          | Reservations on the site by the wave they expect: 1 with a Seeker check or three invites, 2 with one invite, 3 the rest                                                              |
| `reservations.seekerVerified`  | Reservations on the site that passed the Seeker check                                                                                                                                |
| `reservations.telegramWaiting` | Telegram chats waiting for the one message about their wave                                                                                                                          |
| `reservations.invitesCounted`  | Invites counted to reservations on the site (one from the inviter's own network never counts)                                                                                        |
| `reservations.movedToApp`      | Reserved names now in the app with the founder number they brought                                                                                                                   |
| `names.total`, `names.app`     | Every @name; the ones an app account holds (moved from a reservation or claimed in the app)                                                                                          |
| `inboxes`                      | Accounts with a linked messaging inbox                                                                                                                                               |
| `walletsLinked`                | Accounts with a linked wallet                                                                                                                                                        |
| `daily`                        | The 30 days up to today, oldest first: reservations made that day and still held, names claimed straight in the app that day                                                         |

When a name moved to the app is not recorded, so no figure counts moves by day.

### Names

`q` is the start of a name: `a–z`, `0–9` and `_`, up to 20, a leading `@` dropped; empty or absent
lists every name. `limit` is 1–200, default 50. `cursor` is the `next` of the page before; `next` is
`null` on the last page. `total` counts every name that matches `q`. `400 invalid_query`,
`invalid_cursor`, `invalid_limit`.

```json
{
  "total": 2,
  "items": [
    {
      "handle": "olena_k",
      "number": 12,
      "color": "iris",
      "createdAt": "2026-12-08T09:12:44.512Z",
      "status": "reserved",
      "wave": 2,
      "invites": 1,
      "telegram": true,
      "seeker": false
    },
    {
      "handle": "taras",
      "number": null,
      "color": null,
      "createdAt": "2026-12-07T18:03:10.020Z",
      "status": "app",
      "wave": null,
      "invites": null,
      "telegram": false,
      "seeker": true
    }
  ],
  "next": null
}
```

| Field             | `reserved` (on the site)                    | `app` (an app account holds it)                                                    |
| ----------------- | ------------------------------------------- | ---------------------------------------------------------------------------------- |
| `number`          | Its member number                           | The founder number it brought from its reservation; `null` when claimed in the app |
| `color`           | Its card's colour                           | `null`                                                                             |
| `createdAt`       | When it was reserved                        | When it was reserved or claimed                                                    |
| `wave`, `invites` | The wave it expects and its invites         | `null`                                                                             |
| `telegram`        | A chat waits for the message about its wave | `false`                                                                            |
| `seeker`          | It passed the Seeker check                  | The account shows a Seeker badge                                                   |

An answer never holds a key, a passkey or its id, a key subject, a wallet address, a network hash, a
Telegram chat, a Genesis Token or its hash, a card code or an inbox.

### Traffic

The site's Web Analytics from the hosting provider, read by Edge: the panel never holds the
provider's token. `days` counts UTC days up to today (1 is today alone); `since` and `until` are the
start of the first day and of the day after the last. Production pageviews only, the provider's
default. Edge asks only these and keeps the answer for 60 seconds; each request waits at most 10
seconds.

| Field                                        | Provider route (`https://api.vercel.com`, the project and team of the `VERCEL_ANALYTICS_*`)                                                                                                                                             |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `totals`                                     | `GET /v1/query/web-analytics/visits/count`                                                                                                                                                                                              |
| `daily`                                      | `GET /v1/query/web-analytics/visits/aggregate?by=day`                                                                                                                                                                                   |
| `referrers`, `countries`, `devices`, `pages` | The same with `by=referrerHostname`, `country`, `deviceType`, `requestPath`: the top 10 of each. In `pages` every card page (`/c/<code>/`) is one row `/c/…` with the sums of their pageviews and visitors, so no card code leaves Edge |
| `events`                                     | `GET /v1/query/web-analytics/events/aggregate?by=eventName`: the top 20                                                                                                                                                                 |
| `utm.sources`, `utm.campaigns`               | `visits/aggregate` with `by=utmSource`, `utmCampaign`: the top 10 of each                                                                                                                                                               |

```json
{
  "days": 7,
  "since": "2026-12-02T00:00:00.000Z",
  "until": "2026-12-09T00:00:00.000Z",
  "asOf": "2026-12-08T12:00:00.000Z",
  "totals": { "visitors": 310, "pageviews": 912 },
  "daily": [{ "day": "2026-12-02", "visitors": 40, "pageviews": 101 }],
  "referrers": [{ "value": "t.co", "visitors": 120, "pageviews": 300 }],
  "countries": [],
  "devices": [],
  "pages": [],
  "events": [{ "name": "Reserve", "count": 14, "visitors": 14 }],
  "eventsAvailable": true,
  "utm": null,
  "utmAvailable": false
}
```

An empty `value` groups the visits that have none (no referrer: typed in or from an app). A section the
plan does not include (the provider answers `402`; UTM on our plan) comes back `null` with its
`…Available: false`, which is not an error. `400 invalid_days`; `503 traffic_not_configured`
without the three `VERCEL_ANALYTICS_*`; `502 traffic_unavailable` when the provider fails or is late.
The provider's token never appears in an answer, an error or a log.

### Reports

`POST /admin/reports`: `limit` 1–50 (20 by default), `cursor` the `next` of the page before.
`200 { "total", "items", "next", "unverified": true }`; each item
`{ "id", "receivedAt", "reason", "handle", "account", "window": { "reports", "reporters" }, "messages": [{ "sentAt", "author", "text" }] }`:
`handle` the @name bound to the reported inbox when the report came (null for none), `account`
`active`, `deleted` (that name is gone now) or `none`, `window` the reports about the same account in
the 7 days up to this one and how many accounts sent them. No inbox, key, message id or chat id ever
leaves Edge here. `unverified`: the server cannot prove the messages are real (MLS has no message
franking); the panel says so on every page. `400 invalid_cursor`, `400 invalid_limit`.

## Solana RPC

`POST /rpc/:cluster` takes a JSON-RPC request or a batch of up to 20 for `devnet` or `mainnet`, with
allow-listed methods only (`src/rpc.ts`; airdrops on devnet only). A batch of N costs N against the
client limit, whether its answers come from memory or not. Every call to the provider spends its
credits, so a payment found is kept in each instance's memory (`src/rpc-cache.ts`):

| Answer                                        | Kept                                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------------------- |
| `getTransaction`, its block finalized         | a day: a finalized transaction never changes                                        |
| `getTransaction`, found but not finalized yet | 5 seconds; a day once the finalized slot reaches its block                          |
| `getTransaction`, not found (yet)             | not kept: the next look asks the network                                            |
| every other read                              | not kept: while a stock order fills, for one, the app reads the balance every 1.5 s |

- An answer belongs to its cluster, method and params, whatever the order of the keys; the JSON-RPC id
  is not part of it, and every answer carries the asker's own id. Errors are never kept.
- A request of one item that is the same as one on its way shares its answer, except `sendTransaction`,
  `requestAirdrop` and the lookups of a payment (`getTransaction`, `getSignatureStatuses`,
  `getSignaturesForAddress`): the app reads the block height and then looks for the payment, and an
  answer that left the network before that read could show a payment that landed in between as never
  sent. A batch shares nothing: it fails as a whole.
- The finalized slot comes from the answers that pass (a signature listed or reported as `finalized`,
  `getSlot` for finalized data); when a kept answer waits for it, Edge reads it itself, at most every
  10 seconds.
- The memory holds at most 64 MiB, 50 000 answers and 512 KiB per answer; the answer used least
  recently leaves first. Each instance keeps its own: a new instance starts empty.

When the provider refuses for its rate limit or its credits (`429`, `402`), the light reads —
`getAccountInfo`, `getBalance`, `getLatestBlockhash`, `getTokenAccountsByOwner` — go to the cluster's
public endpoint for the next 30 seconds, at most 40 calls per 10 seconds per instance (its published
limits are 100 per 10 s per address and 40 per 10 s per method); after a `429` of its own it is left
alone for 10 seconds. There is no such fallback when the provider is the public endpoint itself. Every
other method still goes to the provider alone, and its refusal reaches the app as
`503 upstream_unavailable` (`502` after a `402`). Never `getSignatureStatuses`: the app reads the block
height and the status in two requests, and a public node that lags or keeps no history would show a
payment that landed as missing past its last valid height.

- Our own limit counts calls, not the items in them: a batch of light reads is one call, however many
  items it holds.
- While the provider rests, a light read that the public endpoint fails (other than with its own `429`)
  is tried on the provider, and when the provider refuses again, on the public endpoint once more: two
  public calls for one request.

Answers pass with every number in its exact text. No answer passed on is larger than 4 MiB, whether it
comes from the provider or is put together from memory: a larger one is `502 upstream_too_large` (the
platform's own limit on a response is 4.5 MB). An answer with neither `result` nor `error` is
`502 upstream_unavailable`. The full `/health` report shows `rpc: { calls, items, failures,
publicEndpoint: { calls, failures, refused }, cache: { entries, bytes, hits, shared, sent } }`, per
cluster where it applies: `items` is what the provider bills.

`npm run replay:rpc` (`scripts/rpc-replay.ts`) replays a day of the app's RPC traffic through this Edge
against a fake chain and counts what reaches the provider, by method: `--instances 3` spreads it over
three instances, `--restart-every 60` starts them again empty every hour, `--edge <src>` runs another
build to compare.

## Devices and the recovery key

With `DEVICES=on` an account has a recovery key and devices. Edge keeps for each account the subject of its recovery key's public key (`r1_…`, a hash) and the subjects of
its device keys, with how and when each came and when it was revoked; never the recovery code, a key
itself or a device's name (sql/pending/2026-12-16-devices.sql). The account is still the subject that holds
its @name: the first device's. Every route that reads a device key takes it to its account first
(`deviceAccount` in src/app.ts): a revoked key, or the old key of an account that moved, answers
`401 device_revoked` everywhere (test/devices.test.ts takes the routes from the router itself). An account
without a recovery key works as before: its key is its account, and `1.2.0` with this server works as it
did. With `DEVICES=off` none of the routes below exist, and what they wrote keeps holding: while the device
tables are there, every route still takes a key to its account, so a revoked key never comes back, and the
recovery key still guards the inbox binding. Only a registry without the tables (the migration not applied,
or undone) reads nothing from them: Edge asks once per instance. The undo (sql/rollback/2026-12-16-devices.sql)
refuses once any account has a recovery key or a hold waits for one: then go forward, never back. A rollback
on Vercel brings an older deployment back with its own settings, and code older than this reads nothing from
the device tables: before the app that moves accounts reaches people, production runs at least one deployment
with this code (`DEVICES=off` will do), and after the first move no rollback goes below it.

Each route takes the usual device proof (`publicKey`, `nonce`, `signature` over the text below); a second
key signs the same text where the route names one. Every key is 64 hex, every signature 128 hex (Ed25519);
`identitySignature` is the inbox's signature, 130 hex. The challenge works once.

#### `POST /account/recovery`

Sets the recovery key of the account the device holds (`{ "recoveryKey", "recoverySignature" }`, and for an
account of an old code `next: { "publicKey", "signature" }`, the key that takes over), text
`LUNKO recovery set v1` / `recovery: <key>` / `next: <key or ->` / `nonce: <nonce>`. With `next` the old key
is revoked at once and the next key acts for the account (`moved: true`). `200 { "set": true, "moved" }`;
`403 no_name`; `409 recovery_exists`, `recovery_key_taken`, `key_listed`, `key_has_name` (a next key with a
@name of its own). Replacing it: `replaces: { "publicKey", "signature" }` of the old recovery key, text
`LUNKO recovery replace v1` / `recovery: <new>` / `replaces: <old>` / `nonce`; `200 { "replaced": true }`;
`403 not_your_recovery_key`. Asked again after a lost answer, every key signing again over a new challenge,
a set, a move and a replace answer `200` the same way and change nothing: the move's old key, which the
first answer revoked, gets `200` here and `401 device_revoked` everywhere else.

#### `POST /account/restore`

A new device joins the account its recovery key holds (`{ "recoveryKey", "recoverySignature" }`), text
`LUNKO account restore v1` / `recovery: <key>` / `handle: <@name or ->` / `nonce`. `200 { "handle",
"inboxId" }`, again harmless. After the account was deleted, its @name waits in the hold with this recovery
key's subject: the same key takes it back with `handle` (the hold keeps only the name's folded form), the
device starts the account again with the same recovery key, and `inboxId` is null until the phone binds
the inbox anew. The recovery key adds the device past the limits a QR keeps: a stolen phone that linked
devices up to them never locks its person out, and the new device then lists them and revokes the rest.
`404 no_account`; `409 handle_needed`, `not_held`, `key_listed`, `key_has_name`; `401 device_revoked`.

#### `POST /devices/offer`, `POST /devices/approve`

A device by QR. The old device leaves the text the new device is to sign for the inbox and its HMAC on the
QR's secret, which never reaches Edge (`{ "device", "text", "mac" }`, text `LUNKO device offer v1` /
`device: <new key>` / `sha256: <of text>` / `mac` / `nonce`), for two minutes; `409 no_recovery_key`,
`key_listed`, `offer_busy`; `429 too_many_offers` (3). The new device reads it (`/devices/approve` with no
answer, text `LUNKO device approve v1` / `sha256: -` / `nonce`: `200 { "text", "mac" }`, `404 no_offer`),
checks the MAC and answers with its `identitySignature` (`sha256: <of identitySignature>`): Edge checks that
signature against the text and adds the device (`200 { "handle", "inboxId" }`; `409 too_many_devices` at
10 active devices, or 256 in all, revoked ones too). The old device reads the
answer (`/devices/offer` with `device` only, text `LUNKO device offer read v1` / `device` / `nonce`:
`200 { "identitySignature" }`) and adds it to the inbox itself.

#### `POST /devices/revoke`, `POST /devices/leave`, `POST /devices`

Revoke: 1–10 device subjects (`k1_…`) with the recovery key (`{ "devices", "recoveryKey",
"recoverySignature" }`, text `LUNKO devices revoke v1` / `devices: <subjects, comma>` / `nonce`);
`200 { "revoked": [...] }`, those that were active; `409 no_recovery_key`, `403 not_your_recovery_key`.
Leave: the device revokes its own key (`LUNKO device leave v1` / `nonce`), `200 { "left" }`. List
(`LUNKO devices v1` / `nonce`): `200 { "recovery": bool, "devices": [{ "subject", "addedAt", "via",
"revokedAt", "self" }] }`, `via` one of `first`, `move`, `code`, `qr`.

Once an account has a recovery key, `POST /inbox/bind` takes `recoveryKey` and `recoverySignature` over
its text too: a device alone, even an unlocked stolen one, cannot move the @name to another inbox
(`403 recovery_key_needed`, `not_your_recovery_key`). Deleting the account deletes its recovery key,
devices and offers with it, and its hold keeps the recovery key's subject (`edge.name_holds.recovery`). The
sweep deletes the offers that ran out (`offers: { "removed" }` in its answer, with `DEVICES=on` only). A
phone that scanned a site transfer code and joined another account before the page confirmed gets no
name: the page hears `409 key_has_name`, and the reservation stays with its Name Key.

## Other routes

| Route                                                                                                   | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                                                                           | `{ status, version }` for everyone. With `Authorization: Bearer <CRON_SECRET>` the full report: whether it runs as production, the reservation switch and open wave, the stores, whether the Telegram bot is `ready` and the sweep `scheduled`, the `.skr` hold and when it ends, whether the operator panel is on and can show traffic (`admin: { on, traffic }`), counters, the model calls left today, the watcher (`watcher`, «Watcher») and how the asking request's place was read (`geo`); no secrets, no addresses |
| `GET /health/upstream`, `GET /cron/probe`                                                               | The watcher of the providers («Watcher»)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `POST /rpc/:cluster`                                                                                    | Solana JSON-RPC for `devnet` or `mainnet`, allow-listed methods; what is kept, and where light reads go while the provider refuses: «Solana RPC»                                                                                                                                                                                                                                                                                                                                                                           |
| `POST /spr/:cluster/rpc`, `POST /spr/:cluster/indexer/:method`, `GET /spr/keys/proving-keys/:set/:file` | Private-ring practice money on devnet. A batch of N on `/spr/:cluster/rpc` costs N; the indexer takes one request, never a batch (`400 method_mismatch`); a proving key waits at most 10 s for its host's headers (`504 upstream_timeout`) and is cut after 10 s without a byte                                                                                                                                                                                                                                            |
| `POST /auth/challenge`                                                                                  | Device challenge (120 s)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `POST /names`                                                                                           | The app claims a @name for its device key: «New @names» below                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `GET /names/pow`                                                                                        | The proof of work of a new @name: «New @names» below                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `POST /names/wallet`                                                                                    | Is this the wallet @name bound? Yes or no, never the address: «Wallet checks» below                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST /names/seeker`                                                                                    | Body `{ "handle" }` (at most 256 bytes): `{ "handle", "seeker", "skr", "checkedAt" }`, checked on mainnet within the last minute                                                                                                                                                                                                                                                                                                                                                                                           |
| `POST /wallet/challenge`, `/wallet/bind`, `/wallet/unbind`, `/wallet/seeker-badge`                      | Wallet binding of an app account (SIWS) and its Seeker badge                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `POST /inbox/bind`, `POST /names/inbox`                                                                 | The account's messaging inbox and the yes-or-no check of it (see «@name ↔ inbox»)                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST /auth/messaging-token`, `GET /.well-known/jwks.json`                                              | Messaging-server tokens for accounts with a @name                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### New @names

`POST /names` gives a @name to the device key that signs for it: body `{ "handle", "publicKey", "nonce",
"signature", "skr"?, "pow"? }`, at most 8 KB, the signature over
`LUNKO name claim v1\nhandle: <name>\nnonce: <nonce>`. `skr` is a sign-in from `POST /seeker/challenge`
that asked for this name with `for.kind: device`; `pow` is the payload of a solved `GET /names/pow`, as
the site sends a reservation's. Edge checks, in this order:

1. The device proof; the challenge works once (`409 nonce_used`).
2. A key that holds a name: `200 { "handle", "status": "already_yours" }` for that name,
   `409 key_has_name` (with `handle`) for another; nothing is checked on mainnet or counted.
3. The proof of work, when it comes: `403 bot_check_failed` for one that is wrong, expired or spent, or
   lighter by more than one doubling than the count asks now. With `NAME_POW=required` a claim without
   one is `403 bot_check_failed` too.
4. The name rules and the `.skr` hold: `409 reserved`, `409 held_for_skr`.
5. The day's count of the client's networks (see «Limits»): `429 limit_reached` with `retry-after`.
6. The registry: `201 { "handle", "status": "claimed" }`, `409 taken`, `409 look_alike`,
   `503 name_check_unavailable`. A claim that makes no new name gives its count back.

Service keys (`SERVICE_KEYS`) need no proof of work, are not counted and may claim the kept-back names.
`GET /names/pow` is an ALTCHA challenge like `GET /reservations/pow`, as hard as the client's networks'
count asks today: the usual work, twice as much once an IPv4 address made `NAME_CLAIMS_PER_DAY` names,
and so on.

### Wallet checks

`POST /names/wallet` tells a payer whether the wallet they are about to pay is the one @name bound: body
`{ "handle", "address" }`, at most 1 024 bytes; `200 { "handle", "bound": true | false }`, never the
address. The asking account may sign the check, adding `publicKey`, `nonce` and `signature` over

```text
LUNKO wallet check v1
handle: <the @name asked about: lowercase, without @>
address: <address>
nonce: <nonce>
```

A signed check needs a key that holds a @name or a service key (`403 no_name`), and its challenge works
once (`409 nonce_used`). With `NAME_WALLET_CHECK=signed` a check nobody signed is
`401 signature_required`; by default it is answered too. Checks count a UTC day per client network (see
«Limits»): `429 rate_limited` with `retry-after`. `400 invalid_handle`, `400 invalid_address`, the device
proof's `400`/`401`.

## Feedback

A person writes from the app what does not work, what is awkward or an idea, with up to
three screenshots they picked themselves, and sees on their phone exactly what goes before they send it.
Edge forwards it to the operator's Telegram bot and keeps none of it. The bot's token and the operator's chat
live only in Edge's environment.

#### `POST /feedback`

Body at most 3 MB + 32 KB: `{ "feedback", "publicKey", "nonce", "signature" }`. `feedback` is a JSON
text, at most 3 MB in UTF-8 (`FEEDBACK_MAX_BYTES`), read strictly (an unknown field is refused):

```json
{
  "v": 1,
  "kind": "broken | awkward | idea",
  "text": "<1–2000>",
  "images": ["<base64 JPEG>"],
  "device": { "model": "Solana Seeker", "os": "Android 15", "app": "0.1.0 (12)", "language": "uk" },
  "reply": false
}
```

At most 3 screenshots, each a JPEG of at most 700 KB (`FEEDBACK_MAX_IMAGE_BYTES`, one budget with the
app, which resizes and re-encodes every one). Edge keeps only the segments a picture needs (JFIF, the
colour profile, Adobe's colour transform, the coding tables and the image data up to its end) and drops
Exif, XMP, IPTC, comments, every other `APPn` and whatever follows the end of the image. The device
facts have fixed forms (`model` letters, digits and `._()+,/-`, at most 64; `os` `Android|iOS|iPadOS`
and a version; `app` a version with an optional build number; `language` a language tag). The device
key signs the digest of the text exactly as sent:

```text
LUNKO feedback v1
sha256: <hex SHA-256 of the feedback text, UTF-8>
nonce: <nonce>
```

The key must hold a @name (`403 no_name`); only then are the screenshots decoded and checked. With
`"reply": true` Edge adds `Відповісти: @<name>`, the name it reads for the signing key itself; the app
cannot name anyone. The operator gets one plain-text
message: the kind, the text, `<model> · <os> · LUNKO <app> · <language>`, and that line. Without
screenshots it is a `sendMessage`; with one, a `sendPhoto`; with two or three, a `sendMediaGroup`, the
message as the caption. A message longer than a caption (1 024) goes first on its own, and the
screenshots follow as an answer to it.

Limits, per UTC day: 5 from one account, 300 from everyone together, 256 MB from everyone together, and
from one client network 15 from an address and 50 from its wider network, whichever accounts send them
(see «Limits»).
Counted in `edge.feedback_counts` before the forward (one row per account under `f1_<HMAC-SHA-256 of its
key subject with AUTH_CHALLENGE_SECRET>`, one row `all`); the feedbacks of one account go one at a time.
`201 { "received": true }` once Telegram took it, or when Telegram's answer did not come in time or was a
server error (it may be there; never sent twice). When it surely did not get there (no connection, or a
`4xx`: a wrong token, a gone chat), the count is given back and Edge answers `503 feedback_unavailable`
with `retry-after: 60`. Refusals: `503 feedback_off` (the bot or the chat is not set), `400
invalid_feedback` (with the field), `403 no_name`, `409 nonce_used`, `429 rate_limited` (5 from this
account today, or the network's day), `503 feedback_busy` (everyone's day is full), the last two with
`retry-after` until the end of the UTC day; the device proof's `400`/`401`. The log holds
`feedback <sent|unsure|not_sent> images=<n>` only: never the text, the kind, the name, the phone, the chat
or the token. The sweep deletes a day's counters once the next day is over.

Feedback goes through the name bot of `TELEGRAM_BOT_TOKEN`, or through a bot of its own when
`TELEGRAM_FEEDBACK_BOT_TOKEN` is set; either way only to the chat of `TELEGRAM_FEEDBACK_CHAT_ID`, the operator's
chat with that bot (their Telegram user id, once they have pressed Start in it). For a bot of its own without a
webhook, `npm run feedback:chat-id` finds that chat: it reads `TELEGRAM_FEEDBACK_BOT_TOKEN` or asks for the
token without showing it, and prints only the bot's @username and the chat id.

## Watcher

Every 10 minutes Vercel Schedules call `GET /cron/probe` (`EDGE_PROBE_SCHEDULE` at build time), with
`Authorization: Bearer <CRON_SECRET>` (`401` otherwise, and nothing is read). One run reads each provider
once, with one more try a second later before a failure counts, 6 s a try:

| Provider             | Read                                                                                                                                                                 | A day (every 10 min)                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Solana mainnet (RPC) | `getSlot` through the same path as `POST /rpc/mainnet`, never the public endpoint                                                                                    | 144 calls (288 on a day it fails throughout)                            |
| Market data          | One SOL price, past the cache; none when a person's market read answered in the last 10 minutes (that answer is the check)                                           | at most 144 (288)                                                       |
| Swaps                | One quote of 0.01 SOL → USDC without a wallet: no transaction, no order; with the production key also the stock list, from Edge's copy while it is under an hour old | 144 (288), and the stock list at most 24 (48); none while swaps are off |

The answer is the run: `200 { checkedAt, checks: { rpc, market, swap: { ok, tries, ms, detail } }, failing,
changed, told, first, alert, state }`, where `detail` is `ok`, `off`, `http_<status>`, `timeout`, `no_answer`,
`unreadable` or an Edge error code (`stock_list_unreadable`, `not_configured`), `changed` what this run saw change and `told` what its message said. It
is `503` with `state: unavailable` when the marks cannot be read or written, so the scheduler shows the run
as failed.

- **The operator's chat.** A provider that starts failing is said once in the chat of
  `TELEGRAM_FEEDBACK_CHAT_ID`, in plain Ukrainian, through the feedback bot (no secret of its own); one
  that works again is said after two good runs in a row, so a provider that fails every other run is
  said once, not each time. A provider still failing after 7 days is said again, and its mark renewed;
  one whose mark lapsed anyway (no run for a whole day) still needs two good runs. The first run of each
  version says once which providers are read and how they are. Outside production a provider switched off
  (swaps off) is forgotten without a message; in production swaps switched off (no `DFLOW_API_KEY`) count
  as failing (`not_configured`), since every swap then answers `503`. Nothing else is sent.
- **Nothing told is lost.** Each change is written as owed in the same transaction that records it, and
  the mark is cleared only once Telegram took the message. One it refused and one whose mark could not be
  cleared stay owed and are said by the next run that reaches the chat (a recovery overtakes an untold
  failure; a change gone before it was told is not told). One it may have taken (`alert: unsure`) is said
  once more, then counted as told, so a slow Telegram never floods the chat; the hourly message about the
  marks works the same way. A fault costs at most one repeated message, never a missed one. Without the
  bot the watcher runs and says nothing (`alert: off`).
- **The marks.** What failed and since when, the last run, each version's start and a message still owed
  are rows of `edge.spent_proofs` (an id that is a keyed hash, and an expiry), so every instance shares
  them without a migration; two runs at once say a change once, and a message still owed is claimed in
  the transaction of the run that says it, so of two overlapping runs only one says it. A failing mark is what the watcher saw,
  whatever Telegram did. One run writes its marks in one transaction, owed messages included: a run whose
  transaction fails records nothing, and the next run sees the same change again. Without a database the
  marks live in the instance's memory.
- **30 s at most.** Every step has its own time: two tries of 6 s and the pause between them, 5 s for
  the marks (a connection to the database waits 4 s), 8 s for Telegram and 2 s to clear what was told,
  28 s in all, inside the function's 30 s (`maxDuration`). A run with the database unreachable ends in
  time and answers `503`; nothing is left half done for the platform to cut.
- **When the marks cannot be reached** (`state: unavailable`), the run answers `503` and the chat hears it,
  with the providers failing right then, at most once an hour per instance, or at once when the run saw a
  change before the marks failed.
- `GET /health/upstream` — public, `{ "status": "ok" | "failing" | "unknown", "checkedAt" }`: whether every
  provider worked at the last run (`unknown`: no run in the past day, or the marks cannot be read), kept
  30 s in the instance and up to about 2 minutes in the CDN (60 s fresh, 60 s stale). Which provider
  fails, and why, is only in the full `/health` report (`watcher`) and the chat.
- The uptime check on GitHub (`server/uptime/check.mjs`) reads it too and fails on `failing`, on `unknown`,
  or on a last run older than 30 minutes; a `404` passes only while `/health` names a version before
  0.3.13. Mia on Fly reads `/health` and this answer every 5 minutes and tells the operator's chat when
  Edge stops answering or the watcher stops running (`server/xmtp/edge-watch.ts`): a line outside Vercel
  and GitHub for the case where Edge itself is down.
- The full `/health` report counts the market reads the watcher made and the ones a person's answer
  stood in for (`marketData.probe: { calls, seen }`).

## Configuration

Environment only; `.env.example` lists every variable. Secrets never go into the repository, a log or
an answer. A whole-number setting takes digits only: one that is set to anything else, or out of its
range, stops the start and names the variable; an empty one takes the default.

| Variable                                                                            | Use                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HOST`, `PORT`                                                                      | Where Edge listens (default `127.0.0.1` and 8787); `PORT` is an integer 1–65 535                                                                                                                                                                                                                                                                                                                                                         |
| `COINGECKO_API_KEY`, `COINGECKO_PLAN`                                               | Market data                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `DFLOW_API_KEY`                                                                     | Swap. Without it development uses DFlow's developer endpoints, which have no stock list (`/swap/equities` then answers `502`), and production answers `503 swap_unavailable`                                                                                                                                                                                                                                                             |
| `RPC_MAINNET_URL`, `RPC_DEVNET_URL`                                                 | Solana RPC upstreams; mainnet also checks Seeker and `.skr`. `RPC_MAINNET_URL` is required in production (a keyed provider URL, `https`); development falls back to the public endpoints                                                                                                                                                                                                                                                 |
| `NAMES_DATABASE_URL`                                                                | Postgres of the registry (schema `edge`); required in production                                                                                                                                                                                                                                                                                                                                                                         |
| `NAMES_DATABASE_CA`                                                                 | The database's CA certificate in PEM (one line with `\n` works too). Set: the database's certificate must chain to it and name the host of `NAMES_DATABASE_URL`, which then names one host. Unset: encrypted, the certificate not checked (see «Database»)                                                                                                                                                                               |
| `NAME_CLAIMS_PER_DAY`                                                               | New @names a UTC day per client network without a proof of work (see «Limits»): an integer 1–100 000, default 50 (20 once the app sends a proof of work)                                                                                                                                                                                                                                                                                 |
| `NAME_POW`                                                                          | `optional` (default) or `required`: whether a new @name needs a proof of work (`GET /names/pow`)                                                                                                                                                                                                                                                                                                                                         |
| `NAME_FIND_PER_DAY`, `NAME_FIND_NEW_PER_DAY`, `NAME_FIND_SEEKER_PER_DAY`            | Searches by @name a UTC day per account (see «Search by @name»): integers 1–100 000, default 20, 5 and 40                                                                                                                                                                                                                                                                                                                                |
| `NAME_FIND_NETWORK_ADDRESS`, `NAME_FIND_NETWORK_WIDE`                               | Searches by @name a UTC day from one address and from its wider network, every account together: integers 1–1 000 000, default 200 and 1 000                                                                                                                                                                                                                                                                                             |
| `NAME_WALLET_CHECK`                                                                 | `open` (default) or `signed`: whether `POST /names/wallet` answers a check nobody signed                                                                                                                                                                                                                                                                                                                                                 |
| `AUTH_CHALLENGE_SECRET`                                                             | HMAC key of challenges, sessions, codes and keyed hashes; required in production. Never rotate it while the waves run: the stored network hashes then match nothing (an invite from the card's own network counts again) and every spent Genesis Token can open wave 1 once more                                                                                                                                                         |
| `PASSKEY_RP_ID`, `PASSKEY_ORIGINS`                                                  | WebAuthn relying party (default `lunko.app`) and accepted origins (default `https://lunko.app`; add the app's `android:apk-key-hash:…`). Local passkeys need `localhost`, never `127.0.0.1`                                                                                                                                                                                                                                              |
| `CORS_ORIGINS`                                                                      | Origins allowed to call Edge from a browser                                                                                                                                                                                                                                                                                                                                                                                              |
| `RESERVATIONS`                                                                      | `on` or `off`: the reservation, Seeker and card routes. Default `off` everywhere, development included                                                                                                                                                                                                                                                                                                                                   |
| `OPEN_WAVE`                                                                         | 0–3: the highest open wave. Default 0 everywhere                                                                                                                                                                                                                                                                                                                                                                                         |
| `DEVICES`                                                                           | `on` or `off`: the routes that change devices and the recovery key (see «Devices and the recovery key»); needs sql/pending/2026-12-16-devices.sql applied first. Off again forgets nothing: while the tables are there, every route still takes a device key to its account. Default `off` everywhere                                                                                                                                    |
| `SKR_HOLD_UNTIL`                                                                    | When the `.skr` hold ends: the date the first wave opens plus 30 days (see the name rules), as an ISO time with its zone, in the form `YYYY-MM-DDThh:mm:ssZ` or with `+hh:mm`; anything else stops the start. Unset until that date is known, and the hold does not end                                                                                                                                                                  |
| `RESERVATION_LIMIT_PER_DAY`                                                         | Reservations a day per IPv6 /64 (one address) before `429 limit_reached` (default 20); from one IPv4 address, where the proof of work starts to grow                                                                                                                                                                                                                                                                                     |
| `RESERVATION_CAP_PER_DAY_V4`                                                        | Reservations a day per IPv4 address before `429 limit_reached` (default 300): one carrier address may carry many people, so this is a safety cap only                                                                                                                                                                                                                                                                                    |
| `RESERVATION_RAMP_V4_24`, `_V6_56`, `_V6_48`                                        | Reservations a day per IPv4 /24 (default 100), IPv6 /56 (40) and IPv6 /48 (200) past which the proof of work doubles, every as many more; never a refusal. The hardest ramp counts: ×16 in all at most                                                                                                                                                                                                                                   |
| `TELEGRAM_BOT_TOKEN`                                                                | The bot's token from BotFather. Unset: the bot is off and `POST /telegram/link` answers `503 telegram_not_ready`. It goes with `TELEGRAM_WEBHOOK_SECRET`: one of the pair without the other stops the start                                                                                                                                                                                                                              |
| `TELEGRAM_WEBHOOK_SECRET`                                                           | 32–256 characters `A–Z a–z 0–9 _ -`, made by the owner: Telegram sends it with every update                                                                                                                                                                                                                                                                                                                                              |
| `TELEGRAM_BOT_USERNAME`                                                             | The bot's name for the `t.me` link (default `LunkoApp_bot`); it must end in `bot`                                                                                                                                                                                                                                                                                                                                                        |
| `TELEGRAM_FEEDBACK_CHAT_ID`, `TELEGRAM_FEEDBACK_BOT_TOKEN`                          | The operator's chat that feedback goes to, and optionally a bot of its own for it (see «Feedback»); without that token feedback goes through the name bot of `TELEGRAM_BOT_TOKEN`. Feedback is on once the chat and a bot are both there; a token of its own without the chat, or the chat without any bot, leaves Edge starting as usual, `POST /feedback` answering `503 feedback_off` and `/health` saying `"telegram": "incomplete"` |
| `TELEGRAM_API_URL`                                                                  | The Bot API origin of both bots (default `https://api.telegram.org`; tests point it at a local fake)                                                                                                                                                                                                                                                                                                                                     |
| `CRON_SECRET`                                                                       | 16–256 characters: the scheduler's `Bearer` for `GET /cron/sweep` and `GET /cron/probe`, and the bearer that reads the full `GET /health` report. Unset, the routes answer `401` to everyone and `/health` gives only `{ status, version }`                                                                                                                                                                                              |
| `EDGE_SWEEP_SCHEDULE`                                                               | Build time only (`npm run build:vercel`): the cron of `GET /cron/sweep`, default `*/5 * * * *`. A plan that runs crons once a day takes a daily one                                                                                                                                                                                                                                                                                      |
| `EDGE_SCHEDULER`                                                                    | Build time only: who calls the sweep and the watcher. `schedules` (default): Vercel Schedules, as path schedules sending a `GET` with the same `Bearer <CRON_SECRET>`; `crons`: Vercel Cron Jobs, as before 0.3.14. One build never writes both. `npx vercel@latest schedules list` shows them                                                                                                                                           |
| `EDGE_PROBE_SCHEDULE`                                                               | Build time only: the cron of `GET /cron/probe` («Watcher»), default `*/10 * * * *`                                                                                                                                                                                                                                                                                                                                                       |
| `DEV_COUNTRY`                                                                       | Off Vercel only: the country (two capital letters, such as `DE`) every request is taken to come from («Where stocks are traded»). Unset, the country is unknown and stocks are not traded; production refuses it at start                                                                                                                                                                                                                |
| `POW_COST`, `POW_COUNTER_MAX`                                                       | Proof-of-work difficulty (defaults 5000 and 600)                                                                                                                                                                                                                                                                                                                                                                                         |
| `POW_RAMP_FROM`, `POW_RAMP_STEP`                                                    | Past `POW_RAMP_FROM` reservations of the day (default 5000), every `POW_RAMP_STEP` more (5000) doubles the counter; with the network ramps, the hardest counts, ×16 in all at most                                                                                                                                                                                                                                                       |
| `RATE_LIMIT_PER_MINUTE`                                                             | Requests per client network (an IPv4 address, an IPv6 /64; its /48 16 times as many) a minute: an integer 1–1 000 000, default 120                                                                                                                                                                                                                                                                                                       |
| `AI_RATE_LIMIT_PER_MINUTE`                                                          | Explanations per client network a minute on `POST /ai/explain`, on top of `RATE_LIMIT_PER_MINUTE`: an integer 1–1 000 000, default 10                                                                                                                                                                                                                                                                                                    |
| `AI_DAILY_CALLS`                                                                    | Model calls per instance a UTC day: an integer 0–10 000 000, default 2000. Cached answers are free; once spent, `POST /ai/explain` answers with the template, in the shape of an answer without a model, until UTC midnight. The same explanation asked while one is on its way shares its call (`ai.shared` in the full `/health` report)                                                                                               |
| `XMTP_JWT_TTL_SECONDS`                                                              | Lifetime of a messaging token: an integer 60–86 400, default 600                                                                                                                                                                                                                                                                                                                                                                         |
| `SERVICE_KEYS`                                                                      | Device keys (hex, comma-separated) of our own services, which may claim kept-back names such as `mia_demo`                                                                                                                                                                                                                                                                                                                               |
| `TRUST_PROXY`                                                                       | `1` behind a proxy that sets the client address (always on Vercel)                                                                                                                                                                                                                                                                                                                                                                       |
| `ADMIN_WALLETS`                                                                     | Wallets that may open the operator panel: base58 Solana addresses, comma-separated. Unset or empty: the panel is off and every `/admin/*` path answers `404`. An entry that is not an address of 32 bytes stops the start                                                                                                                                                                                                                |
| `VERCEL_ANALYTICS_TOKEN`, `VERCEL_ANALYTICS_PROJECT_ID`, `VERCEL_ANALYTICS_TEAM_ID` | `/admin/traffic`: a token that may read the site's Web Analytics (best one scoped to the site's project), the site's project id (`prj_…`) and its team id (`team_…`). All three or none: a part of them stops the start; none, and `/admin/traffic` answers `503 traffic_not_configured`                                                                                                                                                 |

### Database

The schema is in `sql/`. Each file is one transaction that stops at its first error or failed check
and then leaves nothing behind: apply it with `psql -v ON_ERROR_STOP=1 -f <file>`, or send it whole
as one batch, never statement by statement. Each waits at most 5 s for its locks and ends itself when
its client goes quiet for 10 s, so it never holds Edge's queries for long.

The connection is always encrypted. With `NAMES_DATABASE_CA` (the database's CA certificate in PEM) the
database's certificate must also chain to that CA and name the host of `NAMES_DATABASE_URL`, an IP
address included, so nobody on the way can stand in for the database; that URL then names one host.
Without it the certificate is not checked. `npm run check:database` connects the same way with those two
variables and prints only `ok` or the error's code (such as `UNABLE_TO_VERIFY_LEAF_SIGNATURE` or
`ERR_TLS_CERT_ALTNAME_INVALID`), never the URL or the certificate: run it before the CA goes into
production.

| Folder          | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sql/`          | One file per change, applied in name order. `2026-12-07-name-skeletons.sql` (the look-alike form) goes in before v0.2. Applied 2026-12-08, before v0.3.3: `2026-12-08-name-reservations.sql` (the reservation tables, the founder number on `edge.names`, the Telegram chats, the spent Genesis Tokens and the wave times; `GET /cron/sweep` reads them even while reservations are off) and `2026-12-08-inbox-bindings.sql` (the inbox bindings and their spent challenges). Applied 2026-12-10, before v0.3.5: `2026-12-10-account-deletion-and-reports.sql` (`edge.name_holds`, `edge.reports`, the policy that lets Edge delete an app name while its hold exists); before v0.3.6: `2026-12-10-feedback-counters.sql` (`edge.feedback_counts`, the day counters of `POST /feedback`). Applied 2026-12-15, before v0.3.16: `2026-12-15-name-findable.sql` (`edge.findable`, the accounts that can be found by their exact @name) |
| `sql/pending/`  | Written and tested, not applied yet (none now). A file moves into `sql/` under the date it is applied, and its undo in `sql/rollback/` takes the same name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `sql/rollback/` | The undo of a change, run only to go back: never part of the name order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

A migration goes in before the version that reads it, and the deploy is checked at once: v0.3.5 went out after
`2026-12-10-account-deletion-and-reports.sql`, then a free name was checked with `POST /names/check` (`200` with
`"available": true`). Edge 0.3.5 without that migration answers `500` to every claim and to every check of a
free name, because both read `edge.name_holds`. The most the report limits can keep (1 000 reports a day × 32 KB
× 30 days, about 1 GB) fits the database; where it would not, lower `REPORTS_PER_DAY_ALL` in `src/reports.ts`.

## Run and test

```sh
npm install
npm run dev          # http://127.0.0.1:8787, reads .env
npm test             # node --test; the Postgres stores are skipped without a database
npm run test:db      # the same against a local database: before every deploy
npm run check:database # one query to NAMES_DATABASE_URL, checked as Edge checks it
npm run typecheck
npm run build:vercel # one Node function for Vercel (fra1)
```

`npm run test:db` needs `EDGE_TEST_DATABASE_URL`: a local Postgres with every file of `sql/` (and of
`sql/pending/`, if any) applied, reached as `lunko_edge`. Without one it fails rather than skips. Its output
is kept with the deploy. A test file whose process fails as a whole shows in the usual report only as
`test failed`; the run then adds a line with its exit code and what that code means
(`src/silent-exits.ts`). An error in the file names itself above that line; a file that ended with code 1
and no text ended quietly or was ended from outside before its first test reported.

### Reservations on this computer

```sh
npm run dev:reservations     # http://127.0.0.1:8787 with dev/reservations.env: reservations on, every wave open
npm run smoke:reservations   # the site's path against it: a reserved name and a look-alike, secret key,
                             # passkey, status, QR move with the page's confirmation, the key again,
                             # the Telegram link, deletion by a fresh proof only, and a passkey
                             # reservation's backup key: status and QR move with it, then neither
                             # key holds anything
npm run smoke:reservations -- --move <code>   # plays the phone for a QR the page shows (<code>: after #);
                                              # it asks again until the page confirms or declines
```

With a bot token and webhook secret in Edge's settings, `SMOKE_TELEGRAM_SECRET=<the same secret>`
lets the smoke play Telegram too (`/start` from a made-up chat, status, unlink).

The site runs at `http://localhost:5180` (dev) or `:4180` (build): a passkey needs a domain, so never
`127.0.0.1`. `dev/reservations.env` keeps the Telegram bot off whatever `.env` holds, so a local Edge
never reaches the real bot and the Telegram button answers "not yet"; to try the bot, set the pair in
the shell with `TELEGRAM_API_URL` pointing at a fake, as the tests do. Names and reservations live in memory and are gone when Edge stops; `dev:reservations`
does not watch files, so a change to the code needs a restart. Another port: `PORT=8788` in the shell.
The smoke run refuses any address but this computer's and prints no key or code;
`scripts/reservation-smoke.ts` is also the shortest example of every request body.

## Opt-in Android message alerts

Off by default. Apply the device migration and then the notifications migration in `sql/pending`. The first registration requires an active signed device with recovery set up. Set `DEVICES=on` first. Provision the service identity only in the deployment secret store and restrict it to sending messages for this project. Configure `FCM_PROJECT_ID`, `FCM_SENDER_ID`, `FCM_ANDROID_APP_ID`, `FCM_ANDROID_CLIENT_KEY`, `FCM_SERVICE_EMAIL` and `FCM_SERVICE_PRIVATE_KEY`. The client key must be restricted to the publishing certificate and package, Firebase Installations and FCM Registration. Enable `NOTIFICATIONS=on` only after the signed HTTPS channel is configured. Leave it off for builds without the channel.

- `POST /devices/notifications` takes a device challenge and a signature. The three actions are config, enable and disable. The enable signature covers a digest of the registration fields. Return client configuration only to an active signed account, with no shared caching.
- `POST /notifications/wake/:route` requires Standard Webhooks verification. Accept the original bytes, do not record the body or actual route in logs, and use a database claim before forwarding. The original topic and sequence never go to Google. Disable request-body logging and URL-level diagnostics at the hosting layer.
- Expire inactive registrations in the scheduled sweep. Device removal invalidates the registration in the same transaction. A route Edge no longer keeps (revoked, turned off, expired, or an installation Google reports `UNREGISTERED`) answers `410`: after every try of one delivery got it, the messaging server deletes its registration and topics. Until the next message for it arrives, that registration waits there, at most its `recipient_ttl_seconds`. To stop the relay, turn the switch off. To undo the schema, remove the notification tables before the device tables only after explicit confirmation.
- Before release, verify the path with a signed phone and a second sender, including opt-out, expired login and a revoked device. Test with `npm run test:db` against a new local database only.
