# Security policy

## Supported versions

| Component                                   | Version          | Supported |
| ------------------------------------------- | ---------------- | --------- |
| Mobile app (`src/`, `modules/`, `plugins/`) | `1.0.x` (`main`) | Yes       |
| Lunko Edge (`server/edge/`)                 | `0.3.x` (`main`) | Yes       |
| Messaging stack & Mia (`server/xmtp/`)      | `0.1.x` (`main`) | Yes       |

## Security architecture

LUNKO is built around verifiable technical boundaries rather than trust promises:

- **End-to-end encrypted chats between people (`@xmtp/react-native-sdk` 8.0.0, MLS / RFC 9420):** Messages between people are encrypted on the sender's device and decrypted on the recipient's device. Our messaging server (`server/xmtp/`) stores and delivers encrypted envelopes and sees minimal metadata (who talks to whom, and when), never the text of messages between people. Conversations with bots (such as Mia) are conversations with the LUNKO server and are explicitly labelled on screen.
- **Encrypted local storage & backup isolation:** Messaging identity keys and SQLCipher database keys stay in Android hardware-backed secure storage (`expo-secure-store`). Cloud backups and USB device-transfer extraction are disabled (`android:allowBackup="false"`, `plugins/with-no-backup.js`).
- **Non-custodial wallet & hardware-readable transactions:** Keys stay in the user's wallet via Mobile Wallet Adapter (`@wallet-ui/react-native-kit`, Seed Vault on Solana Seeker). Neither the app, Lunko Edge, nor Lunko AI ever holds private wallet keys or moves funds on a user's behalf. Person-to-person payments (`src/features/pay/util/payment-instructions.ts`) use explicit `ComputeBudget`, idempotent ATA creation, and `TransferChecked` (or `SystemProgram.transfer` for SOL) with a read-only Solana Pay `reference` key — no address lookup tables and no on-chain `Memo` text.
- **Zero provider keys in the client:** The Android app and public repository carry zero API keys, zero keyed RPC URLs, and zero third-party analytics SDKs. Market data, allowlisted Solana JSON-RPC (`server/edge/src/rpc.ts`), swap orders, and AI explanations run exclusively through Lunko Edge (`server/edge/`).
- **On-device privacy boundaries:** Per-reader translation runs locally after decryption via Google ML Kit (`modules/translate-native`) with ML Kit telemetry disabled (`plugins/with-no-telemetry.js`) and a native log filter (`modules/translate-native/android/src/main/cpp/log_filter.c`) that drops `native`-tagged translation lines before logcat on Android 11+. `Lunko, check …` command detection (`src/features/chats/util/check-command.ts`) runs locally on the phone so ordinary chat messages never trigger network calls, and `POST /ai/explain` (`server/edge/src/ai.ts`) accepts only structured public market metrics under a zero-data-retention model policy.
- **Continuous secret & dependency scanning:** Every CI run (`.github/workflows/ci.yml` and `npm run ci:local`) scans full git history with `gitleaks` and audits all three lockfiles (`package-lock.json`, `server/edge/package-lock.json`, `server/xmtp/package-lock.json`) with `osv-scanner` (`scripts/osv-gate.mjs`).

## Reporting a vulnerability

Please report security vulnerabilities privately through either channel:

1. **GitHub Private Vulnerability Reporting:** click **Report a vulnerability** on this repository's **Security** tab.
2. **E-mail:** write to [hello@lunko.app](mailto:hello@lunko.app).

Never open a public issue, pull request, or discussion for an unpatched vulnerability: doing so exposes users before a fix is released.

A helpful report includes:

- the affected component, version, commit hash, or APK SHA-256;
- clear steps to reproduce or a self-contained proof of concept;
- the security or privacy boundary affected and observed impact.

## What happens next

We will confirm receipt of your report, keep you informed while we investigate and prepare a fix, and notify you once the release is published. If you wish, we will credit you in the release notes. We do not pay for reports.

Please allow reasonable time for a fix to ship before disclosing an issue publicly.

## Scope

This policy covers the code in this repository: the Android mobile app (`src/`, `modules/`, `plugins/`) and the first-party backend services in `server/edge/` and `server/xmtp/`. When testing against live LUNKO endpoints, never access other people's accounts or send disruptive traffic. Vulnerabilities in third-party wallets, networks, or upstream data providers should be reported directly to their maintainers.
