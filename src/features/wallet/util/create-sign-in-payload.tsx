import { Account, type SignInPayload, type SolanaClusterId } from '@wallet-ui/react-native-kit'

import { IDENTITY_URI, SIGN_IN_DOMAIN } from '@/core/config'
import { WalletSignInSession } from '@/features/wallet/util/create-sign-in-session'

export const EXPIRES_AT_SECONDS = 60

// Sign-in proves who holds the account, and the account's Seeker identity (Genesis Token,
// .skr name) lives on mainnet. So the sign-in message always names mainnet, even when
// payments run on devnet.
export const SIGN_IN_CHAIN_ID = 'solana:mainnet' as SolanaClusterId

export function createSignInPayload({
  account,
  session,
  statement,
}: {
  account: Account
  cluster?: SolanaClusterId
  session: WalletSignInSession
  statement: string
}): SignInPayload {
  const issuedAt = session.issuedAt.toISOString()

  return {
    address: account.address.toString(),
    chainId: SIGN_IN_CHAIN_ID,
    domain: SIGN_IN_DOMAIN,
    expirationTime: new Date(session.issuedAt.getTime() + EXPIRES_AT_SECONDS * 1000).toISOString(),
    issuedAt,
    nonce: session.nonce,
    notBefore: issuedAt,
    requestId: session.requestId,
    statement,
    uri: IDENTITY_URI,
    version: '1',
  }
}
