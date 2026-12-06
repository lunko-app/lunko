import Constants from 'expo-constants'

interface LunkoExtra {
  deviceTools?: boolean
  edgeUrl?: string
  identityUri?: string
  miaInbox?: string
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

/** Inbox id of Mia, the demo contact: a scripted bot on our server (H-03), when the build names one. */
export const MIA_INBOX: string | undefined = extra.miaInbox

/** Device check screens (Tools tab, network settings). A build for other people turns them off. */
export const DEVICE_TOOLS: boolean = extra.deviceTools !== false
