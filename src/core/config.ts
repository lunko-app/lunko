import Constants from 'expo-constants'

interface LunkoExtra {
  edgeUrl?: string
  identityUri?: string
  xmtpTestBot?: string
  xmtpUrl?: string
}

const extra = (Constants.expoConfig?.extra ?? {}) as LunkoExtra

function requireHttpsOrigin(value: string | undefined): string {
  if (!value) {
    throw new Error('identityUri is missing from the app config')
  }
  const url = new URL(value)
  if (url.protocol !== 'https:') {
    throw new Error('identityUri must use https')
  }
  return url.origin
}

/** The https address that wallets show during authorization. Never a custom scheme. */
export const IDENTITY_URI = requireHttpsOrigin(extra.identityUri)

/** Sign-in with Solana uses the host of the identity address as its domain. */
export const SIGN_IN_DOMAIN = new URL(IDENTITY_URI).host

/** Base URL of the Lunko Edge server. */
export const EDGE_URL = (extra.edgeUrl ?? 'http://localhost:8787').replace(/\/$/, '')

/** Messaging server (XMTP backend). Every request carries a short-lived token from Lunko Edge. */
export const XMTP_URL = (extra.xmtpUrl ?? 'http://127.0.0.1:5050').replace(/\/$/, '')

/** Inbox id of the development test bot, when the build names one. */
export const XMTP_TEST_BOT: string | undefined = extra.xmtpTestBot
