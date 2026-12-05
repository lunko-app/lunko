# LUNKO

**Life in your colors.**

LUNKO is a social app for Android, built on Solana. This repository holds the app and its server, Lunko Edge.

> **Status: early development.** Today the app connects a mobile wallet, signs in with Solana and signs messages and
> transactions; Lunko Edge serves market data, a Solana RPC proxy and a health check. Most of the product is not built
> yet.

## Repository layout

| Path           | What it is                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/`         | The Android app: Expo SDK 58, React Native 0.88, Expo Router. Wallets connect through Mobile Wallet Adapter with `@wallet-ui/react-native-kit` and `@solana/kit` 8. |
| `server/edge/` | Lunko Edge, the app's server, on Node 24. Third-party keys live here and never in the app.                                                                          |
| `plugins/`     | Expo config plugins.                                                                                                                                                |
| `scripts/`     | CI helpers: `ci-local.mjs` runs the CI checks on a workstation, `osv-gate.mjs` decides which dependency findings fail the build.                                    |

## Run the app

The app uses native modules, so it runs as a development build (`expo-dev-client`), not in Expo Go.

```bash
npx solana-mobile@latest doctor   # check the Android toolchain
npm ci
npm run android                   # build the development client and start Metro
```

For a test wallet on an emulator, `npx solana-mobile@latest device install fakewallet` installs Fake Wallet.

### Configuration

Build-time values, read from the environment or a local `.env` file (see `.env.example`). None of them is a secret.

| Variable                | Default                 | Meaning                                                                                                                                                                                     |
| ----------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LUNKO_IDENTITY_URI`    | `https://lunko.app`     | The app identity wallets show. It must be an https origin: wallets end the session when it is a custom scheme. Wallets check the app against `/.well-known/assetlinks.json` on this origin. |
| `LUNKO_EDGE_URL`        | `http://localhost:8787` | Lunko Edge base URL. From an emulator or a phone on USB, forward the port with `adb reverse tcp:8787 tcp:8787`.                                                                             |
| `LUNKO_ANDROID_PACKAGE` | `app.lunko.dev`         | Android application id of the development build.                                                                                                                                            |

Sign In With Solana always names `solana:mainnet` as the chain and uses the host of `LUNKO_IDENTITY_URI` as the domain,
whichever cluster the app is set to.

## Run Lunko Edge

```bash
cd server/edge
npm ci
npm start   # http://127.0.0.1:8787
npm test
```

| Route                                   | What it does                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `GET /health`                           | Version, uptime, cache and proxy counters.                                           |
| `GET /market/global`, `/market/price`   | CoinGecko data through a cache; every answer carries its as-of time and attribution. |
| `GET /market/token/solana/:address`     | Token data by mint address.                                                          |
| `POST /rpc/devnet`, `POST /rpc/mainnet` | Solana JSON-RPC behind a method allowlist.                                           |
| `GET /.well-known/jwks.json`            | Public key for the messaging server's access tokens.                                 |

Provider keys belong in Lunko Edge's environment only: a local `server/edge/.env` (never committed) or the host's secret
store. `server/edge/.env.example` lists the variables.

## Checks

`npm run ci:local` runs what CI runs: TypeScript, ESLint, Prettier, the unit tests of the app and of Lunko Edge,
gitleaks over the whole history and osv-scanner over both lockfiles. To scan staged changes for secrets before every
commit:

```bash
git config core.hooksPath .githooks
```

## Security

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## Licence and trademarks

The code is licensed under the [Apache License 2.0](LICENSE); see also [NOTICE](NOTICE). The LUNKO name, the `lunko.`
wordmark and the Lunko character are not covered by the licence: see [TRADEMARKS.md](TRADEMARKS.md).

LUNKO started from the [expo-kit-wallet](https://github.com/solana-mobile/templates) template by Solana Mobile.
