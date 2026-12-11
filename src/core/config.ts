import Constants from 'expo-constants'

import { BUILD_FLAGS, type BuildFlags } from '@/core/build-flags'

interface LunkoExtra {
  buildFlags?: Partial<BuildFlags>
  deviceTools?: boolean
  edgeUrl?: string
  marketEdgeUrl?: string
  identityUri?: string
  hostedMiaInbox?: string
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
export const EDGE_URL = (extra.edgeUrl ?? 'https://lunko-edge.vercel.app').replace(/\/$/, '')

/**
 * Market data and swap quotes. The same Edge as everything else, unless a development build points
 * them at a local Edge that already has routes the hosted one does not.
 */
export const MARKET_EDGE_URL = (extra.marketEdgeUrl ?? EDGE_URL).replace(/\/$/, '')

/**
 * Solana JSON-RPC through Lunko Edge, which forwards an allowlist of methods. Provider addresses
 * and keys stay on the server; the app never calls an RPC provider directly.
 */
export const EDGE_RPC_URL = {
  devnet: `${EDGE_URL}/rpc/devnet`,
  mainnet: `${EDGE_URL}/rpc/mainnet`,
} as const

/** Messaging server (XMTP backend). Every request carries a short-lived token from Lunko Edge. */
export const XMTP_URL = (extra.xmtpUrl ?? 'https://lunko-xmtp.fly.dev').replace(/\/$/, '')

/** Inbox id of the development test bot, when the build names one. */
export const XMTP_TEST_BOT: string | undefined = extra.xmtpTestBot

/** Inbox id of Mia, the demo contact: a scripted bot on our server (H-03), when the build names one. */
export const MIA_INBOX: string | undefined = extra.miaInbox

/**
 * Every inbox that is Mia: the build's own and the one on our hosted server. A chat with any of them
 * says "Mia" and "Demo bot", never a contact's name (H-03, T-216).
 */
export const MIA_INBOXES: ReadonlySet<string> = new Set(
  [extra.miaInbox, extra.hostedMiaInbox].filter((inbox): inbox is string => Boolean(inbox)),
)

/** Device check screens (Tools tab, network settings) behind developer mode. A build for people has none. */
export const DEVICE_TOOLS: boolean = BUILD_FLAGS.deviceTools
export { BUILD_FLAGS }
