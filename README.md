<p align="center">
  <img src="docs/screenshots/00-hero-banner.png" alt="LUNKO — Private chat. One-tap stocks." width="100%" />
</p>

<h1 align="center">LUNKO</h1>

<p align="center">
  <strong>Private chat. One-tap stocks.</strong><br />
  <a href="https://github.com/lunko-app/lunko/actions/workflows/ci.yml"><img src="https://github.com/lunko-app/lunko/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/lunko-app/lunko/releases/latest"><img src="https://img.shields.io/badge/Android_APK-v1.3.0_(arm64--v8a)-7C5CFF" alt="Android APK v1.3.0" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-3B82F6" alt="Apache 2.0" /></a>
  <a href="https://lunko.app"><img src="https://img.shields.io/badge/Web-lunko.app-9FE870" alt="lunko.app" /></a>
</p>

LUNKO is the private messenger with money on Solana. Messages are encrypted on your device using the open MLS standard: our server can't see the text of messages between people. Money is non-custodial: keys stay in your wallet, and we can't move your money. One private app. You decide what it becomes.

LUNKO `1.3.0` is available first on **Solana Seeker** through the Solana dApp Store, and as a signed APK for other Android phones. This repository contains the React Native + Expo mobile app ([src/](src/)), its zero-key proxy and identity server **Lunko Edge** ([server/edge/](server/edge/)), and the self-hosted XMTP 8.0.0 messaging stack with **Mia**, our scripted demo contact ([server/xmtp/](server/xmtp/)).

> **Install on Solana Seeker or Android (`arm64-v8a`):**
> Download **[`lunko-1.3.0.apk`](https://github.com/lunko-app/lunko/releases/download/v1.3.0/lunko-1.3.0.apk)** from [GitHub Releases](https://github.com/lunko-app/lunko/releases/tag/v1.3.0) · `SHA-256: 1dbea484f81b7264a4d2d17f56da5bf8b8af07d6d76a13fbef54c290cfe73760` · Signed with LUNKO's publisher key (`DB:B8:03:56…91:80:01:EE`, verified via [`lunko.app/.well-known/assetlinks.json`](https://lunko.app/.well-known/assetlinks.json)).

### New in `1.3.0`

- **Your account comes back:** a new recovery key brings your `@name` to a new phone. People you know show up in **Requests**, and the chat carries on where it was. Earlier messages don't move. Already on LUNKO? Make your new key in **Menu › Recovery key**.
- **Your devices:** link another phone with a QR code, or revoke a lost one with your recovery key, in **Menu › Devices**. A revoked device stops getting new messages within seconds, 10 minutes at the latest. What's already on it stays there.
- **Message alerts:** off until you turn them on. Google receives an empty signal and can see your IP address, installation ID and delivery times. Message text and names stay out of the signal.

### Key capabilities

- **Terms of Use and Privacy Policy before sign-up:** readable in all 14 interface languages on the welcome and `@handle` screens, before an account exists, and later in **Menu** and **About LUNKO**.
- **Private conversations with no language barrier:** End-to-end encrypted 1:1 chats over IETF MLS (`@xmtp/react-native-sdk` 8.0.0), `@name` onboarding with no phone number, no ads, and no data selling, plus per-reader on-device translation across **14 interface languages** (`de`, `en`, `es`, `et`, `fr`, `id`, `lt`, `lv`, `pl`, `pt`, `ru`, `tr`, `uk`, `vi`) after decryption — everyone reads in their own language, and the original is always one tap away.
- **`Lunko, check …` in chat & Lens:** Type `Lunko, check SKR` or `Lunko, check NVDAx` right inside any chat composer (or share a link from another app, paste a Solana mint, or scan a QR code on the **Lunko** tab's **Lens**) to share a **Living Card** with live CoinGecko & GeckoTerminal metrics, an OHLCV mini-chart, 8 deterministic on-device risk signals (`Risk signals, not a verdict`), recent pool buy/sell pressure from up to 300 trades, top-40 holder breakdown, and a plain two-sentence summary.
- **Non-custodial Solana money & one-tap tokenized stocks:** Person-to-person `SOL`, `USDC`, and `SKR` transfers with **Verified Requests** and confirmed on-chain **Receipts** (`Lunko charges nothing for person-to-person transfers. The Solana network fee is shown before you sign.`), plus public Solana swaps and data cards for tokenized stocks via DFlow (`Swaps run through DFlow as ordinary public Solana transactions.`).
- **Recovery key:** back up your account when you sign up or later in **Menu**, and bring your `@name` back after a reinstall or on a new phone with **I already have an account**. Only you keep this key: LUNKO doesn't store it and can't restore it. Whoever has it can bring your account back and revoke your devices. It gives no access to money: that stays in your wallet.
- **App lock:** your PIN or fingerprint when you open LUNKO, open **Money** and before you pay outside **Money**. Turn it on in **Menu › App lock**. Only this phone knows your PIN: LUNKO can't remind you of it.
- **Duress PIN:** a separate code wipes LUNKO's data on this phone. Use it if someone forces you to open LUNKO. A wipe doesn't touch your wallet or the money in it. Your recovery key brings your handle back. Earlier messages won't come back.
- **Findable by handle:** people can find you by handle only if you turn this on. LUNKO has no directory of people: you can only find someone by their exact handle. A first message from someone new lands in **Requests**.
- **Messages that wait for you:** messages go out in the background; one that didn't go out waits with **Try again** or **Delete**, also after the app was closed.
- **A clear swap:** the amount and the network fee up front; the slippage limit and the price impact under **Details**, which opens by itself when the price impact reaches 1% or the slippage limit is above 2%.
- **Verified receipts:** a receipt for a Verified Request checks the payer, the amount and the payment's reference, and shows when it was confirmed.
- **My LUNKO:** eight themes, a chat wallpaper, text and icons under **Look**; the bar at the **Bottom**, as an **Island**, at the **Top**, at the **Side** or in a **Custom** layout; every feature outside chats, calls and security switched on and off one by one or with four ready modes (**Messenger only**, **Friends & trips**, **Market & analytics**, **Wallet only**); and **Rearrange**, to drag the bar and screen blocks into place, with every change undoable. The tab bar can fold into a handle (**Layout › Bar › Hides**).
- **Saved:** a chat with yourself for notes, photos and files, pinned at the top of **Chats**: notes with a title, folders, search, export for Obsidian as one `.md` file, and a Living Card kept with a note.
- **Stocks beside your money, amounts in your own currency:** a tokenized stock you bought shows in **My money** beside `SOL`, `USDC` and `SKR`, with its amount and an estimate in the currency you pick in **Menu** (by default the one of your phone's country); a tap opens its Living Card.
- **Money commands in chat:** type `buy 0.1 SOL`, `sell …` or `send …` in a chat and a chip above the keyboard opens the pre-filled review card, where you sign in your wallet; the Send button still sends your words as an ordinary encrypted message. Written amounts are read the way your language writes numbers, and an amount that reads two ways is asked for instead of guessed.
- **Safer links and sign-in:** from outside, the app opens invitations only and everything else lands on the start screen; the wallet sign-in text is checked before you sign.
- **Native Solana Seeker experience:** Mobile Wallet Adapter + **Seed Vault** biometric signing (with runtime capability detection across MWA 1.0 and 2.0 wallets), mainnet Sign-In With Solana (SIWS) bound to `https://lunko.app`, one-tap `.skr` wallet ownership verification right on the `@handle` sign-in screen, server-verified Seeker Genesis Token badge and primary `.skr` name, and transactions clean for hardware wallets (`TransferChecked`, no lookup tables, no on-chain `Memo`).

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/screenshots/01-chat-mia.png" alt="Chat with Mia, a demo bot: a Living Card with risk signals and a Verified Request in practice money" /><br /><sub>Chat with a Living Card</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/02-tokenized-stock.png" alt="NVIDIA xStock: price chart, Buy and Sell, and Use like money" /><br /><sub>Tokenized stock</sub></td>
    <td align="center" width="33%"><img src="docs/screenshots/03-swap.png" alt="Swap screen with the minimum received, the network fee and the network" /><br /><sub>Public Solana swap</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/04-lens.png" alt="Lens: paste a token address or scan a QR code to see a Living Card" /><br /><sub>Lens</sub></td>
    <td align="center"><img src="docs/screenshots/05-money.png" alt="Money screen with a veiled balance and the market colour" /><br /><sub>Money</sub></td>
    <td align="center"><img src="docs/screenshots/06-my-lunko.png" alt="My LUNKO: look and layout of the app" /><br /><sub>My LUNKO</sub></td>
  </tr>
</table>

<sub>Screens captured on a Solana Seeker. Market prices & charts: <a href="https://www.coingecko.com/en/api">Data provided by CoinGecko</a> · On-chain pool, holder & trade data: <a href="https://www.geckoterminal.com">On-chain data provided by GeckoTerminal</a>.</sub>

---

## System architecture & privacy boundaries

The Android build contains no provider credentials, embedded Google configuration, keyed RPC URLs or analytics SDK. Choosing message alerts in Menu requests Android permission. Only then does the phone obtain a restricted client setting from Lunko Edge and register with Google. The messaging server sends a signed HTTPS callback to Edge. Google delivers an empty wake signal and can see the installation identifier, IP address and delivery time. The phone syncs the encrypted inbox and creates a generic notification locally. Turning alerts off stops local display immediately. Remote removal needs a connection.

```mermaid
flowchart LR
  subgraph Phone["Solana Seeker / Android Phone (app.lunko)"]
    UI["Chats · Money · Lens · My LUNKO"]
    MLS["XMTP 8.0.0 MLS + SQLCipher\n(Hardware-backed SecureStore)"]
    MLK["On-Device Google ML Kit\n(Offline Translation + Logcat Filter)"]
    CMD["Local Check Parser & Risk Engine\n(8 Deterministic Signals)"]
    MWA["Mobile Wallet Adapter\n(Seed Vault / Phantom / Solflare)"]
    UI --> MLS
    MLS --> MLK
    UI --> CMD
    UI --> MWA
  end

  subgraph Messaging["Self-Hosted Messaging (server/xmtp/)"]
    XNODE["XMTP 8.0.0 Node + Postgres 17\n(Encrypted Envelopes Only)"]
    MIA["Mia Scripted Demo Bot\n(22h Auto-Retention Purge)"]
  end

  subgraph Edge["Lunko Edge — Zero-Key Proxy (server/edge/)"]
    MKT["/market/* Bounded TTL Cache"]
    RPC["/rpc/* Allowlisted JSON-RPC\n+ Mainnet SIWS / SGT / .skr Verifier"]
    SWP["/swap/* DFlow Quote & Submit"]
    AI["POST /ai/explain (Public Metrics Only,\nZDR Claude Haiku + 14-Lang Fallback)"]
    AUTH["@name Registry & EdDSA XMTP JWTs"]
  end

  MLS <-->|"TLS gRPC (MLS Ciphertext)"| XNODE
  XNODE <--> MIA
  CMD -->|"Asset Mint / Coin ID Only"| MKT
  CMD -->|"Structured Public Metrics Only"| AI
  UI --> AUTH
  UI --> SWP
  UI --> RPC
  MWA -->|"User Signs in Seed Vault"| RPC

  MKT -->|"x-cg-pro-api-key"| CG["CoinGecko Pro / Analyst\n& GeckoTerminal Onchain (20 Endpoints)"]
  RPC -->|"Hidden Upstream Key"| SOL["Solana Mainnet & Devnet"]
  SWP -->|"Hidden Upstream Key"| DFL["DFlow Equities & Swaps"]
```

| Action in LUNKO                | On Your Phone                                                                 | LUNKO Servers (`Edge` + `XMTP`)                                                                                   | Public Solana / Upstream Providers                                                                |
| :----------------------------- | :---------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| **1:1 chat between people**    | Encrypted & decrypted locally (MLS / SQLCipher)                               | Encrypted envelopes + minimal routing metadata (who talks to whom, and when); **never message text**              | Nothing on-chain                                                                                  |
| **Per-reader translation**     | Runs locally on device after decryption (Google ML Kit, works offline)        | **Nothing leaves your phone**                                                                                     | Nothing                                                                                           |
| **`Lunko, check SKR` in chat** | Command detected locally; chat messages never hit the network                 | `Edge` sees only the asset identifier & public market figures (`POST /ai/explain` runs under Zero Data Retention) | CoinGecko / GeckoTerminal see `Edge`'s server IP, never yours                                     |
| **Chat with `Mia` (Demo bot)** | Explicitly labelled `Demo bot. This is a conversation with the LUNKO server.` | `Mia` decrypts messages to reply by script and purges them within 22 hours                                        | Practice money (devnet) or optional refunded mainnet micro-transfer                               |
| **Person-to-person transfer**  | Verified Request checked locally + via `Edge`; signed in Seed Vault / MWA     | `Edge` proxies allowlisted RPC calls without exposing your IP to the RPC provider                                 | Sender, recipient, token, and amount are public on Solana (`TransferChecked`, **no `Memo` text**) |
| **Swaps & tokenized stocks**   | Simulated before opening your wallet; signed in Seed Vault / MWA              | `Edge` proxies DFlow order quotes (POST body keeps addresses out of URL logs)                                     | Public Solana swap transaction via DFlow                                                          |

---

## Quick start

You need an Android phone with a Solana wallet that speaks Mobile Wallet Adapter — **Seed Vault Wallet** on Solana Seeker, **Phantom**, or **Solflare** — or an Android emulator with **Fake Wallet** (`npx solana-mobile@latest device install fakewallet`).

1. **Install & start in 30 seconds (no phone number, no wallet required upfront):** Install the signed release APK from [Releases](https://github.com/lunko-app/lunko/releases/latest), pick your language, and claim a free `@name`.
2. **Open Mia & see on-device translation:** In **Chats**, open **Mia**. She is a scripted demo bot with no AI — the header states `Demo bot. This is a conversation with the LUNKO server.` Tap **Say hi**. Mia replies in another language so your phone translates her messages locally on device after decryption; tap **Original** on any bubble to view her exact words.
3. **Type `Lunko, check SKR` or `Lunko, check NVDAx` right in chat:** The composer recognises the check command locally on your phone and offers matching Solana tokens and tokenized stocks with official CoinGecko logos. Tap **Check** to drop a **Living Card** into the chat:
   - Inspect the `1h · 1d · 7d` OHLCV price mini-chart, paired liquidity in `SOL` / `USDC` / `USDT` pools, 24-hour volume, holder count, and recent buy/sell trade balance across up to 300 pool trades.
   - Review the deterministic risk signals (issuer mint & freeze rights, honeypot check, GT Score, ordinary top-10 holder concentration, developer share, and token age) and Lunko's two-sentence explanation.
   - Tap **Details** to inspect up to 40 largest holders (with pool, exchange, and regulated-issuer labels), the holder-count history chart (`7d · 30d · max`), and locked liquidity per pool.
   - You can also open the **Lunko** tab (**Lens**) to paste any Solana mint address, scan a token QR code, or share a token link straight from Telegram or X into LUNKO.
4. **One-tap Swap or Verified Request signed in Seed Vault / MWA:**
   - Tap **+ Buy** on any Living Card (or open **Money → Swap** / **Stocks**) to review the amount and the Solana network fee up front (and the one-time token account rent when applicable), with the minimum received, the slippage limit, the price impact and the route under **Details**, before signing in your wallet.
   - In Mia's chat, review her **Verified Request** (`Mia's wallet signed this request, and LUNKO checks that the address belongs to Mia`) showing who is asking, the exact token amount, the `≈` fiat estimate in your chosen currency from **Menu**, and the network fee. Tap **Pay** and confirm in **Seed Vault** (double-tap + fingerprint on Seeker) or your MWA wallet. Once confirmed on Solana, an on-chain **Receipt** appears in chat. _(Practice money on devnet has no real value; when real-money demo mode is active on mainnet, Mia asks for `0.1 USDC` and sends it back to your wallet.)_
5. **Optional Seeker badge & `.skr` name:** Connect your wallet in **Money** via Sign-In With Solana, then tap **Show Seeker badge** — Lunko Edge verifies your Seeker Genesis Token and primary `.skr` domain on Solana mainnet before displaying them on your profile and payment receipts.

---

## Market data (CoinGecko & GeckoTerminal)

Every market data request flows through **Lunko Edge** ([server/edge/src/coingecko.ts](server/edge/src/coingecko.ts) and [server/edge/src/market.ts](server/edge/src/market.ts)):

- **Zero API keys in the APK:** Lunko Edge holds `COINGECKO_API_KEY` in server memory and attaches `x-cg-pro-api-key` on outbound requests to `https://pro-api.coingecko.com/api/v3`. The mobile app calls only Lunko Edge `/market/*` routes ([src/features/market/data-access/market-edge.ts](src/features/market/data-access/market-edge.ts)).
- **Bounded TTL caching & resilient fallback:** Responses are cached per normalized query in [server/edge/src/cache.ts](server/edge/src/cache.ts) (60 s to 12 h, strictly capped under 24 hours at 23 h `MAX_AGE_MS`). Upstream `404` responses are negative-cached for 5 minutes as `404 no_data` so screens render `"No data"` (never `0`) without hammering upstream; transient upstream errors serve the last cached payload marked `stale: true` with its original `asOf` timestamp.
- **On-screen attribution and timestamps:** Every Edge market envelope returns `{ data, asOf, cache, attribution }`. Every screen with CoinGecko market data displays `"As of HH:MM"` and links **`Data provided by CoinGecko`** (`https://www.coingecko.com/en/api`); every screen with on-chain pool, holder, score, or trade data also links **`On-chain data provided by GeckoTerminal`** (`https://www.geckoterminal.com`).

### Endpoint map

The **20 CoinGecko REST and on-chain endpoints** LUNKO uses, wired across [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts) and [server/edge/src/market.ts](server/edge/src/market.ts) (exposed via 16 Edge `/market/*` routes in [server/edge/src/app.ts](server/edge/src/app.ts)):

| #   | CoinGecko / Onchain Endpoint                                   | Edge Route & Cache TTL                                             | Product Feature                                                                                                                                                                                      | Edge & App Implementation                                                                                                                                                                                                                                                              |
| --- | -------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `GET /global`                                                  | `GET /market/global` (5 min)                                       | **Market colour** ("Market Weather") on the Money tab: sunny, calm, cloudy, or rainy with Lunko still and 24h market-cap change                                                                      | [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts), [src/features/market/ui/market-ui-weather.tsx](src/features/market/ui/market-ui-weather.tsx), [src/features/market/util/market-weather.ts](src/features/market/util/market-weather.ts)                                   |
| 2   | `GET /simple/price`                                            | `GET /market/price` (60 s)                                         | Display-time `≈` fiat estimates (`USD`, `EUR`, `UAH`, etc. chosen in Menu) on payment requests, receipts, holdings, and Living Cards                                                                 | [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts), [src/features/pay/data-access/use-fiat-estimate.ts](src/features/pay/data-access/use-fiat-estimate.ts), [src/features/market/data-access/use-usd-rate.ts](src/features/market/data-access/use-usd-rate.ts)               |
| 3   | `GET /onchain/networks/solana/tokens/{address}`                | `GET /market/token/solana/:address` (10 min)                       | Living Card core metrics by contract mint (`include=top_pools&include_composition=true`): USD price, supply, 24h volume, and paired `SOL`/`USDC`/`USDT` reserve liquidity                            | [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts), [src/features/market/data-access/token-card.ts](src/features/market/data-access/token-card.ts)                                                                                                                           |
| 4   | `GET /onchain/networks/solana/tokens/{address}/info`           | `GET /market/token/solana/:address/info` (10 min)                  | Token security & metadata: GT Score and sub-scores, `mint` authority, `freeze` authority, honeypot flag, holder count, and developer share                                                           | [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts), [src/features/market/data-access/token-card.ts](src/features/market/data-access/token-card.ts), [src/features/market/util/risk-signals.ts](src/features/market/util/risk-signals.ts)                                     |
| 5   | `GET /onchain/networks/solana/tokens/{address}/pools`          | `GET /market/token/solana/:address/pools` (10 min)                 | Top 20 DEX pools sorted by `h24_volume_usd_desc` (filtering out zero-volume fake-liquidity pools), DEX names, pool creation dates, and 24h tx counts                                                 | [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts), [src/features/market/data-access/token-details.ts](src/features/market/data-access/token-details.ts)                                                                                                                     |
| 6   | `GET /onchain/networks/solana/pools/multi/{addresses}`         | `GET /market/pools/solana/multi` (1 h)                             | Batch inspection of up to 30 pools: locked liquidity percentage, exchange name, and two-sided token reserve composition                                                                              | [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts), [src/features/market/data-access/token-details.ts](src/features/market/data-access/token-details.ts)                                                                                                                     |
| 7   | `GET /onchain/networks/solana/tokens/{address}/top_holders`    | `GET /market/token/solana/:address/holders` (1 h, Analyst)         | Up to 40 largest holders with exchange, pool, burn, and issuer labels; computes ordinary-holder top-10 concentration (no trader PnL rankings)                                                        | [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts), [src/features/market/data-access/token-details.ts](src/features/market/data-access/token-details.ts), [src/features/chats/ui/chat-ui-living-card-details.tsx](src/features/chats/ui/chat-ui-living-card-details.tsx)     |
| 8   | `GET /onchain/networks/solana/tokens/{address}/holders_chart`  | `GET /market/token/solana/:address/holders-chart` (1 h, Analyst)   | Historical holder-count growth chart across `7` days, `30` days, and `max` inside Living Card **Details**                                                                                            | [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts), [src/features/market/ui/market-ui-holders-chart.tsx](src/features/market/ui/market-ui-holders-chart.tsx), [src/features/chats/ui/chat-ui-living-card-details.tsx](src/features/chats/ui/chat-ui-living-card-details.tsx) |
| 9   | `GET /onchain/networks/solana/pools/{pool}/trades`             | `GET /market/pools/solana/:address/trades` (60 s, Analyst)         | Last 300 trades of the primary pool (24h), filtered for anomalies and matched by exact token side into buy/sell counts and USD volume pressure without exposing trader wallet addresses or tx hashes | [server/edge/src/coingecko.ts](server/edge/src/coingecko.ts), [src/features/market/data-access/pool-trades.ts](src/features/market/data-access/pool-trades.ts), [src/features/chats/ui/chat-ui-living-card.tsx](src/features/chats/ui/chat-ui-living-card.tsx)                         |
| 10  | `GET /onchain/networks/solana/tokens/{mint}/ohlcv/{timeframe}` | `GET /market/token/solana/:address/chart` (2 min – 6 h, Analyst)   | On-chain OHLCV candle charts (`1h`, `1d`, `7d`, `30d`, `90d`, `1y`, `max` with multi-page history & flat empty-interval handling) for Living Card mini-charts and tokenized stock pages              | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/chats/ui/chat-ui-mini-chart.tsx](src/features/chats/ui/chat-ui-mini-chart.tsx), [src/features/market/ui/market-ui-price-chart.tsx](src/features/market/ui/market-ui-price-chart.tsx)                             |
| 11  | `GET /coins/list`                                              | Internal map (`include_platform=true`, 12 h)                       | Bidirectional CoinGecko `coin_id ↔ Solana mint` index across all listed assets so Market lists and search resolve exact Solana mints                                                                 | [server/edge/src/market.ts](server/edge/src/market.ts)                                                                                                                                                                                                                                 |
| 12  | `GET /coins/markets`                                           | `GET /market/list` & `/market/search` (5 min; stablecoin set 12 h) | Market tab sections (`solana-ecosystem`, `solana-meme-coins`, `real-world-assets-rwa`), stablecoin filtering, and top gainers/losers (`≥ $100K` 24h volume floor)                                    | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/market/market-feature-screen.tsx](src/features/market/market-feature-screen.tsx)                                                                                                                                 |
| 13  | `GET /onchain/simple/networks/solana/token_price/{addresses}`  | `GET /market/list?section=stocks` (5 min, batches of 100)          | Live on-chain USD price, 24h change, 24h volume, and market cap for tokenized stocks and long-tail Solana tokens                                                                                     | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/market/data-access/market-screen.ts](src/features/market/data-access/market-screen.ts)                                                                                                                           |
| 14  | `GET /onchain/networks/solana/tokens/multi/{addresses}`        | `GET /market/list?section=stocks` (12 h, batches of 50)            | Batch on-chain names and token logos for tokenized stocks not yet listed as CoinGecko coins                                                                                                          | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/market/data-access/market-screen.ts](src/features/market/data-access/market-screen.ts)                                                                                                                           |
| 15  | `GET /search/trending`                                         | `GET /market/trending` (10 min)                                    | Trending CoinGecko coins enriched with their Solana mint addresses                                                                                                                                   | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/market/ui/market-ui-sections.tsx](src/features/market/ui/market-ui-sections.tsx)                                                                                                                                 |
| 16  | `GET /onchain/networks/solana/trending_pools`                  | `GET /market/trending` (5 min)                                     | 24-hour trending Solana DEX pools (`duration=24h&include=base_token`)                                                                                                                                | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/market/ui/market-ui-sections.tsx](src/features/market/ui/market-ui-sections.tsx)                                                                                                                                 |
| 17  | `GET /search`                                                  | `GET /market/search?q=` (10 min)                                   | Unified query across CoinGecko coins, exact Solana mints, and tokenized stock tickers (`NVDA`, `NVDAx`, `SKR`) for `Lunko, check …`, Market search, and Swap picker                                  | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/chats/ui/chat-ui-check-bar.tsx](src/features/chats/ui/chat-ui-check-bar.tsx), [src/features/swap/ui/swap-ui-picker.tsx](src/features/swap/ui/swap-ui-picker.tsx)                                                 |
| 18  | `GET /coins/{id}`                                              | `GET /market/coin/:id` (2 min)                                     | Full asset page: multi-currency prices (`USD`/`EUR`/`UAH`), market cap, FDV, 24h range, `1h`/`24h`/`7d`/`30d`/`1y` changes, supply, ATH/ATL, and plain-text description                              | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/market/market-feature-asset.tsx](src/features/market/market-feature-asset.tsx)                                                                                                                                   |
| 19  | `GET /coins/{id}/market_chart`                                 | `GET /market/coin/:id/chart` (5 min – 6 h)                         | Coin price, volume, and market-cap line series across `1`, `7`, `30`, `90`, `365`, and `max` days                                                                                                    | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/market/ui/market-ui-price-chart.tsx](src/features/market/ui/market-ui-price-chart.tsx)                                                                                                                           |
| 20  | `GET /coins/{id}/ohlc`                                         | `GET /market/coin/:id/ohlc` (5 min – 6 h)                          | Coin candlestick OHLC charts across `1`, `7`, `30`, `365`, and `max` days                                                                                                                            | [server/edge/src/market.ts](server/edge/src/market.ts), [src/features/market/ui/market-ui-price-chart.tsx](src/features/market/ui/market-ui-price-chart.tsx)                                                                                                                           |

### Risk signals on the device

Risk signals on every Living Card come from a deterministic rule engine running on the reader's phone ([src/features/market/util/risk-signals.ts](src/features/market/util/risk-signals.ts)):

- Evaluates **8 transparent signals**: GT Score, real paired pool liquidity against `SOL`/`USDC`/`USDT` (ignoring single-sided token value that an active minter could inflate), honeypot flag, mint authority, freeze authority (distinguishing regulated stablecoins and tokenized stocks in [src/features/market/util/regulated-issuers.ts](src/features/market/util/regulated-issuers.ts) as `caution` with an explanation rather than unregulated freeze `danger`), ordinary top-10 holder concentration (excluding pools, exchanges, burn addresses, and regulated-issuer treasury accounts), developer share, and token age.
- Outputs `calm`, `caution`, or `danger` — always accompanied by plain text (`Risk signals, not a verdict`), and never labels any token `"safe"`.

---

## Solana Mobile integration

| Capability                                                        | How LUNKO implements it                                                                                                                                                                                                                                                                                                                                                                                               | Code paths                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Official `expo-kit-wallet` foundation**                         | Built directly from Solana Mobile's `expo-kit-wallet` template with `@wallet-ui/react-native-kit` 4, `@solana-mobile/mobile-wallet-adapter-protocol` 3.0.2, and `@solana/kit` 8.                                                                                                                                                                                                                                      | [package.json](package.json), [src/features/core/data-access/app-providers.tsx](src/features/core/data-access/app-providers.tsx)                                                                                                                       |
| **Mobile Wallet Adapter & Seed Vault**                            | Connects to Solana Seeker's **Seed Vault Wallet** (biometric fingerprint + double-tap confirmation; keys stay in hardware Seed Vault), Phantom, Solflare, and Fake Wallet. Uses `signAndSendTransactionMessageWithSigners` with pre-flight simulation, persisted pending-payment reconciliation across app restarts, and concurrent on-chain `reference` polling — never auto-retrying after a closed wallet session. | [src/features/wallet/](src/features/wallet/), [src/features/pay/util/execute-payment.ts](src/features/pay/util/execute-payment.ts)                                                                                                                     |
| **Mainnet Sign-In With Solana (SIWS) & Digital Asset Links**      | App identity is `https://lunko.app` (enforced `https://` origin in [src/core/config.ts](src/core/config.ts), verified by wallets against `https://lunko.app/.well-known/assetlinks.json`). Lunko Edge issues single-use HMAC nonces and verifies Ed25519 signatures on `solana:mainnet` — including message-signing fallback for wallets without native `signIn`.                                                     | [src/features/wallet/util/create-sign-in-payload.tsx](src/features/wallet/util/create-sign-in-payload.tsx), [server/edge/src/siws.ts](server/edge/src/siws.ts), [server/edge/src/wallets.ts](server/edge/src/wallets.ts)                               |
| **Verified Seeker Genesis Token (SGT) & `.skr` primary domain**   | Never self-reported by the client and never shown on bots. Only after the user taps **Show Seeker badge** does Lunko Edge query Solana mainnet to verify Token-2022 group membership (`GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te`), enforce one-mint-per-account uniqueness, re-check token ownership on display, and forward-resolve the wallet's primary `.skr` domain via ANS & TLD House.                      | [server/edge/src/solana-identity.ts](server/edge/src/solana-identity.ts), [server/edge/src/wallets.ts](server/edge/src/wallets.ts)                                                                                                                     |
| **Native `SKR`, `USDC`, and `SOL` transfers & Verified Requests** | Assets are matched strictly by mint contract address (`SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3` for `SKR` on mainnet) with decimals and token program (`Token` vs `Token-2022`) read from the mint account at runtime. Payment requests are cryptographically signed and bound to the sender's verified wallet.                                                                                                   | [src/features/pay/util/pay-assets.ts](src/features/pay/util/pay-assets.ts), [src/features/pay/util/pay-request.ts](src/features/pay/util/pay-request.ts), [src/features/pay/util/verify-pay-request.ts](src/features/pay/util/verify-pay-request.ts)   |
| **Transactions clean for hardware wallets**                       | Payment transactions contain only explicit `ComputeBudget`, idempotent ATA creation (`CreateIdempotent`), and `TransferChecked` (or `SystemProgram.transfer` for `SOL`) with a read-only Solana Pay `reference` account — zero address lookup tables and zero on-chain `Memo` text. Confirmed receipts are read directly from on-chain transaction balances.                                                          | [src/features/pay/util/payment-instructions.ts](src/features/pay/util/payment-instructions.ts), [src/features/pay/util/chain-transfer.ts](src/features/pay/util/chain-transfer.ts)                                                                     |
| **Extended wallet wait & store release hardening**                | Raises the MWA client timeout from 90 s to 180 s so users can inspect details in Seed Vault without premature timeouts, builds `arm64-v8a` store releases (`app.lunko`) with compressed native libraries and without the development client, and enables R8 minification/resource shrinking with `-keep` rules for MWA, XMTP JNI, and Google ML Kit.                                                                  | [plugins/with-wallet-wait.js](plugins/with-wallet-wait.js), [plugins/with-release-rules.js](plugins/with-release-rules.js), [plugins/with-store-abi.js](plugins/with-store-abi.js), [plugins/with-store-packaging.js](plugins/with-store-packaging.js) |

---

## How Lunko AI works

Lunko is an AI helper. He only sees what you show him. Lunko explains. He doesn't tell you what to buy.

1. **Local on-device command parsing ([src/features/chats/util/check-command.ts](src/features/chats/util/check-command.ts), [src/features/chats/ui/chat-ui-check-bar.tsx](src/features/chats/ui/chat-ui-check-bar.tsx)):** Typing `Lunko, check SKR`, `Lunko, check NVDAx`, `@lunko SOL`, or localized check verbs across all 14 UI languages (`Lunko, перевір …`, `Lunko, prüfe …`, `Lunko, revisa …`, etc.) is matched strictly on the phone inside the composer. Normal private chat messages never match and never trigger any network request. Choosing an asset sends only `lunko://asset/solana/<mint>` over the encrypted XMTP chat — never surrounding conversation text.
2. **Public-data-only zero-data-retention AI gateway (`POST /ai/explain` in [server/edge/src/ai.ts](server/edge/src/ai.ts), client in [src/features/market/data-access/ai-explain.ts](src/features/market/data-access/ai-explain.ts)):** Accepts exclusively `dataClass: "public"` — structured public CoinGecko numbers, pool trade shares, and deterministic risk signal levels. Requests carrying unexpected fields or free-form chat text are rejected with `400`. Lunko Edge calls Anthropic's Messages API (`claude-haiku-4-5` by default; startup refuses any non-zero-data-retention model) with `cache_control: { type: "ephemeral" }` on the fixed system prompt and caches validated summaries for 5 minutes per `(mint, lang, metrics)` key.
3. **Deterministic safety guard & 14-language template fallback:** Every model output must pass `validateAiExplanation` in [server/edge/src/ai.ts](server/edge/src/ai.ts) (rejecting buy/sell recommendations, forbidden safety verdicts, raw addresses, or markup) and is badged **`Written by AI`** (`ai: { role: "wrote", by: "lunko" }`) with an `ⓘ` transparency and report sheet. Whenever `ANTHROPIC_API_KEY` is unset, offline, rate-limited, or rejected by the guard, Edge seamlessly returns deterministic two-sentence templates across all 14 languages (`source: "template"`, `ai: null`). Server logs record only `class`, `tier`, `model`, `outcome`, and token counts — never prompts, responses, or token names.
4. **Non-custodial boundary:** Lunko AI never reads private chats on its own, never holds keys, and never signs or moves money (`Lunko prepares a payment. You always confirm it.`).

---

## Messaging & on-device translation

- **MLS end-to-end encryption (`@xmtp/react-native-sdk` 8.0.0):** People-to-people chats run over our self-hosted XMTP 8.0.0 node ([server/xmtp/compose.yaml](server/xmtp/compose.yaml)), gated by short-lived EdDSA access tokens signed by Lunko Edge (`GET /.well-known/jwks.json`, [server/edge/src/xmtp-tokens.ts](server/edge/src/xmtp-tokens.ts)). Our server sees minimal metadata (who talks to whom, and when) and never sees message text between people. Local SQLCipher databases and identity keys live in Android hardware-backed secure storage with backups disabled ([plugins/with-no-backup.js](plugins/with-no-backup.js)).
- **On-device per-reader translation ([modules/translate-native/](modules/translate-native/), [src/features/chats/data-access/use-translated-text.ts](src/features/chats/data-access/use-translated-text.ts)):** Translation happens on your device, after decryption, via Google ML Kit across 14 UI languages. Token tickers, amounts, `@handles`, URLs, and emoji are preserved intact ([src/features/chats/util/translation-pieces.ts](src/features/chats/util/translation-pieces.ts)), ML Kit usage telemetry is disabled ([plugins/with-no-telemetry.js](plugins/with-no-telemetry.js)), and a native C filter ([modules/translate-native/android/src/main/cpp/log_filter.c](modules/translate-native/android/src/main/cpp/log_filter.c)) drops ML Kit's `native`-tagged lines before logcat on Android 11+.
- **Honest demo contact (`Mia`, [server/xmtp/mia.ts](server/xmtp/mia.ts)):** Mia is a deterministic scripted bot (`server/xmtp/script.ts`, no AI) labelled `Demo bot. This is a conversation with the LUNKO server.` She automatically purges messages older than 22 hours from her encrypted local store every 30 minutes ([server/xmtp/retention.ts](server/xmtp/retention.ts)) and never displays a Seeker badge or `.skr` domain.

---

## Repository layout

| Path                         | Description                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [src/](src/)                 | Android app source: Expo SDK 58, React Native 0.88, Expo Router, 14-language i18n catalogs (`src/i18n/`), chats, Lens, Living Cards, non-custodial payments, DFlow swaps, and Mobile Wallet Adapter integration.                                                                                                                                                                  |
| [modules/](modules/)         | First-party native Expo modules, including `modules/translate-native` (on-device Google ML Kit translation + logcat filter) and `modules/invite-native`. The native code has host tests: `modules/*/test/` for the logcat filter and the optional ML-DSA-44 signer (against NIST's ACVP vectors), and `modules/private-rings/rust/run-host-tests.sh` for the private rings crate. |
| [plugins/](plugins/)         | Expo config plugins: R8 release keep rules, 3-minute MWA wallet wait, `arm64-v8a` store ABI, compressed native libraries and no development client in store builds, QR-only camera permissions, backup blocking, and ML Kit telemetry opt-out.                                                                                                                                    |
| [server/edge/](server/edge/) | **Lunko Edge** (Node 24, TypeScript): CoinGecko & GeckoTerminal caching proxy, allowlisted Solana JSON-RPC proxy, DFlow swap & tokenized-stock proxy, zero-data-retention AI explanation gateway, SIWS & Seeker Genesis Token / `.skr` mainnet verifier, `@name` registry, and XMTP JWT issuer. Full API contract: [server/edge/README.md](server/edge/README.md).                |
| [server/xmtp/](server/xmtp/) | Self-hosted XMTP 8.0.0 + PostgreSQL 17 Docker setup, end-to-end messaging smoke check, and **Mia** (`mia.ts`). Details: [server/xmtp/README.md](server/xmtp/README.md).                                                                                                                                                                                                           |
| [scripts/](scripts/)         | Local CI runner ([scripts/ci-local.mjs](scripts/ci-local.mjs)), OSV dependency vulnerability gate ([scripts/osv-gate.mjs](scripts/osv-gate.mjs)), and the store build with its APK check ([scripts/build-store-apk.sh](scripts/build-store-apk.sh), [scripts/check-store-apk.mjs](scripts/check-store-apk.mjs)).                                                                  |

---

## Local setup and development

### Prerequisites

- **Node.js 24+** (`>= 24.3.0` for native TypeScript execution in `server/edge` and `server/xmtp`)
- **Android SDK & JDK 17** (verify with `npx solana-mobile@latest doctor`)
- **Docker** (optional — needed only when running a local XMTP 8.0.0 node instead of the hosted servers)

### 1. Run the Android app

Because LUNKO uses custom native modules (Mobile Wallet Adapter, XMTP MLS, on-device ML Kit translation), it runs as an Expo development build (`expo-dev-client`), not in Expo Go. Without a local `.env`, the app connects to the hosted Lunko Edge, XMTP server, and Mia out of the box.

```bash
npx solana-mobile@latest doctor                 # verify Android SDK, Java, and emulator setup
npm ci
cp .env.example .env                            # optional: inspect build-time settings (zero secrets)
npm run android                                 # build the native Android client and start Metro
```

On an Android emulator without a hardware wallet, install Solana Mobile's Fake Wallet:

```bash
npx solana-mobile@latest device install fakewallet
```

#### App build-time variables (`.env.example`)

None of these values is a secret — third-party keys never enter the mobile app.

| Variable                | Default                         | Purpose                                                                                                                                                                                                       |
| ----------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LUNKO_IDENTITY_URI`    | `https://lunko.app`             | HTTPS app origin shown by MWA wallets; its host is the SIWS domain, and wallets verify `/.well-known/assetlinks.json` on this origin.                                                                         |
| `LUNKO_ANDROID_PACKAGE` | `app.lunko.dev`                 | Android application ID (`app.lunko.dev` for side-by-side dev builds; `app.lunko` for store releases). The store ID alone makes a build for people, and the build stops on any development-only setting below. |
| `LUNKO_DEVICE_TOOLS`    | unset (`1`)                     | Set to `0` for a build for people with another ID (strips internal diagnostic screens and developer mode from the JS bundle and manifest). `1` is refused with the store ID.                                  |
| `LUNKO_EDGE_URL`        | `https://lunko-edge.vercel.app` | Base URL of Lunko Edge (`http://localhost:8787` when running Edge locally with `adb reverse`).                                                                                                                |
| `LUNKO_MARKET_EDGE_URL` | `LUNKO_EDGE_URL`                | Optional dev override pointing `/market/*` and `/swap/*` at a local Edge while keeping auth on `LUNKO_EDGE_URL`. Refused with the store ID.                                                                   |
| `LUNKO_XMTP_URL`        | `https://lunko-xmtp.fly.dev`    | XMTP 8.0.0 gRPC/HTTP2 server URL (`http://127.0.0.1:5050` locally).                                                                                                                                           |
| `LUNKO_MIA_INBOX`       | hosted Mia inbox                | 64-char hex XMTP inbox ID of Mia (`npm run mia` in `server/xmtp` prints the local inbox ID). Refused with the store ID.                                                                                       |
| `LUNKO_XMTP_TEST_BOT`   | empty                           | Optional 64-char hex inbox ID of the local echo bot (`npm run bot` in `server/xmtp`). Refused with the store ID.                                                                                              |

### 2. Run Lunko Edge locally (`server/edge/`)

All third-party provider keys (`COINGECKO_API_KEY`, `RPC_MAINNET_URL`, `DFLOW_API_KEY`, `ANTHROPIC_API_KEY`) live only in `server/edge/.env` (ignored by git) or your hosting secret store — see [server/edge/.env.example](server/edge/.env.example). When keys are omitted locally, Edge falls back to CoinGecko's public tier, public Solana RPCs, DFlow's developer endpoints, and deterministic 14-language AI explanation templates.

```bash
cd server/edge
npm ci
cp .env.example .env                            # add optional provider keys locally; never commit .env
npm start                                       # http://127.0.0.1:8787
npm test                                        # run all Lunko Edge unit & integration tests
```

Key routes served by Lunko Edge (complete specification in [server/edge/README.md](server/edge/README.md)):

| Route                                                                      | Purpose                                                                                                                                                                                                             |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                                              | Status and server version only; the full readiness report needs the scheduler secret.                                                                                                                               |
| `GET /market/*`                                                            | Cached CoinGecko & GeckoTerminal routes (`global`, `price`, `list`, `trending`, `search`, `coin/:id`, `token/solana/:address`, `pools`, `holders`, `holders-chart`, `chart`, `trades`) with `asOf` and attribution. |
| `POST /ai/explain`                                                         | Zero-data-retention 2-sentence explanation of `public` token metrics & risk signals (`claude-haiku-4-5`), with deterministic 14-language template fallback.                                                         |
| `GET /swap/equities`, `POST /swap/*`                                       | Tokenized stock directory, swap order building, signed transaction forwarding, and fill verification via DFlow (POST bodies keep wallet addresses and signatures out of URL logs).                                  |
| `POST /rpc/devnet`, `POST /rpc/mainnet`                                    | Allowlisted Solana JSON-RPC proxy hiding upstream API keys and shielding client IP addresses from RPC providers.                                                                                                    |
| `POST /wallet/challenge`, `POST /wallet/bind`, `POST /wallet/seeker-badge` | Mainnet SIWS verification, wallet binding, and on-chain Seeker Genesis Token + `.skr` verification.                                                                                                                 |
| `POST /names/*`, `POST /inbox/bind`, `GET /.well-known/jwks.json`          | `@name` registration, opt-in search by exact `@name`, cryptographic `@name ↔ XMTP inbox` binding, and EdDSA public keys for XMTP node authentication.                                                               |

### 3. Run the local messaging server & Mia (`server/xmtp/`)

```bash
cd server/edge && npm ci
cd ../xmtp && npm ci
npm run setup                                   # generates .local/ config, DB password, and dev JWT key (gitignored)
docker compose up -d --wait                     # starts XMTP 8.0.0 and PostgreSQL 17 on http://127.0.0.1:5050
```

In a second terminal, start Lunko Edge wired to the local messaging key, verify end-to-end encrypted delivery, and launch Mia:

```bash
cd server/edge && npm run dev:messaging         # starts Edge on :8787 with the local XMTP JWT key
cd server/xmtp && npm run smoke                 # verifies JWT auth enforcement + bidirectional E2EE DM
cd server/xmtp && npm run mia                   # starts Mia locally and prints her LUNKO_MIA_INBOX id
```

When testing against local servers from a USB-connected phone or Android emulator, forward both ports:

```bash
adb reverse tcp:8787 tcp:8787
adb reverse tcp:5050 tcp:5050
```

### 4. Build the store APK (`app.lunko`)

The store build comes from this repository alone: no `.env` file (the script stops on one), a native project made afresh by `expo prebuild`, `arm64-v8a` only, R8 on, native libraries compressed in the download, and no development client, developer tools or microphone permission. The APK comes out unsigned; only the publisher signs it, with the store's key.

```bash
npm ci
bash scripts/build-store-apk.sh --max-workers=3   # Gradle arguments are passed through
node scripts/check-store-apk.mjs android/app/build/outputs/apk/release/app-release-unsigned.apk
```

`check-store-apk.mjs` checks the package and version against `package.json` and `app.config.ts`, that the APK carries no signature (or, with `--signed-by <SHA-256>`, exactly the publisher's certificate), the permissions against a fixed list, no debuggable flag, plain-text traffic or backups, no development client or speech recognition classes, manual messaging initialization with automatic registration and analytics disabled, no bundled Google configuration or provider keys, https servers only, `arm64-v8a` libraries on 16 KB pages, `zipalign -c -P 16`, and the download size. CI runs the same build and check on every change.

---

## Tests and checks

Run the app, server, secrets and dependency checks of [.github/workflows/ci.yml](.github/workflows/ci.yml) locally with [scripts/ci-local.mjs](scripts/ci-local.mjs): TypeScript across all three packages, ESLint, Prettier, app unit tests (Jest), Lunko Edge tests, the desktop shell's `cargo fmt --check` and Rust unit tests, `gitleaks` across full git history, and `osv-scanner` across all four lockfiles (the three npm ones and `desktop/src-tauri/Cargo.lock`). The desktop shell steps need `cargo` with `rustfmt` on PATH; without a web build in `dist-desktop/` they use a one-line stand-in page, as CI does:

```bash
npm run ci:local
```

CI also builds the store APK from a clean checkout and checks it with `check-store-apk.mjs` (see [Build the store APK](#4-build-the-store-apk-applunko)), and runs host tests of the native code:

```bash
bash modules/translate-native/test/run-log-filter-tests.sh   # the log filter against a stand-in liblog (jni.h from JAVA_HOME or an NDK)
bash modules/practice-vault/test/run-signer-tests.sh         # the ML-DSA-44 signer core against NIST's ACVP vectors, fetched by pinned commit
bash modules/private-rings/rust/run-host-tests.sh            # the private rings crate, with its wallet SDK at the pinned commit
```

At `1.3.0` the suites hold 2303 app tests, 440 Lunko Edge tests and 163 tests for the messaging server and Mia. The native host tests make 12 checks of the log filter, 14 of the signer core plus 25 NIST key generation and 15 signature verification vectors, and 2 unit tests of the private rings crate.

To enable the pre-commit secret-scanning hook locally:

```bash
git config core.hooksPath .githooks
```

## Security

Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Licence and trademarks

The source code in this repository is licensed under the [Apache License 2.0](LICENSE); see [NOTICE](NOTICE) for third-party attributions. The LUNKO name, the `lunko.` wordmark, the «Chat-Coil» mark, and the Lunko character are not covered by the source licence: see [TRADEMARKS.md](TRADEMARKS.md).

LUNKO started from the [expo-kit-wallet](https://github.com/solana-mobile/templates) template by Solana Mobile.
