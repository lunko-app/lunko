import type {
  AppIdentity,
  Base64EncodedAddress,
  Chain,
  SignInPayload,
} from '@solana-mobile/mobile-wallet-adapter-protocol'
import { type Address, getAddressCodec, getBase64Encoder } from '@solana/kit'
import type { WalletIcon } from '@wallet-standard/core'

import type { SkrOwnershipProof, WalletChallenge } from '@/features/account/data-access/edge-account'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { signInBytes } from '@/features/wallet/util/sign-in-bytes'

const SIWS_FEATURE = 'solana:signInWithSolana'

export interface ChallengeRawAccount {
  readonly address: Base64EncodedAddress
  readonly icon?: WalletIcon
  readonly label?: string
}

export interface ChallengeSignInResult {
  readonly address: Base64EncodedAddress
  readonly signed_message: string
  readonly signature: string
}

export interface ChallengeAuthorizationResult {
  readonly accounts: readonly ChallengeRawAccount[]
  readonly auth_token: string
  readonly sign_in_result?: ChallengeSignInResult
}

export interface ChallengeWalletSession {
  getCapabilities(): Promise<{ readonly features?: readonly string[] }>
  authorize(params: {
    chain?: Chain
    identity: AppIdentity
    sign_in_payload?: SignInPayload
  }): Promise<ChallengeAuthorizationResult>
  signMessages(params: { addresses: Base64EncodedAddress[]; payloads: Uint8Array[] }): Promise<Uint8Array[]>
}

export interface AuthorizedWalletAccount {
  readonly address: Address
  readonly addressBase64: Base64EncodedAddress
  readonly icon?: WalletIcon
  readonly label: string
}

export interface SignedWalletChallenge extends SkrOwnershipProof {
  readonly authorization: {
    readonly accounts: AuthorizedWalletAccount[]
    readonly authToken: string
    readonly selectedAccount: AuthorizedWalletAccount
  }
}

/** The exact SIWS text for `address`, matching `server/edge/src/siws.ts` and the wallet-standard spec. */
export function signInMessageText(challenge: WalletChallenge, address: string): string {
  return [
    `${challenge.domain} wants you to sign in with your Solana account:`,
    address,
    '',
    challenge.statement,
    '',
    `URI: ${challenge.uri}`,
    `Version: ${challenge.version}`,
    `Chain ID: ${challenge.chainId}`,
    `Nonce: ${challenge.nonce}`,
    `Issued At: ${challenge.issuedAt}`,
    `Expiration Time: ${challenge.expirationTime}`,
  ].join('\n')
}

function decodeBase64Address(encoded: Base64EncodedAddress): Address {
  return getAddressCodec().decode(getBase64Encoder().encode(encoded))
}

function toAuthorizedAccounts(accounts: readonly ChallengeRawAccount[]): AuthorizedWalletAccount[] {
  return accounts.map((account) => {
    const decoded = decodeBase64Address(account.address)
    return {
      address: decoded,
      addressBase64: account.address,
      icon: account.icon,
      label: account.label ?? ellipsify(String(decoded), 8),
    }
  })
}

/**
 * Signs an Edge SIWS challenge in one MWA session with runtime capability detection (DECISIONS A-06):
 * wallets advertising `solana:signInWithSolana` receive `sign_in_payload` inside `authorize`;
 * wallets without native SIWS (including legacy MWA 1.0 wallets) receive a clean `authorize` followed
 * by `signMessages` with standard base64 over the canonical SIWS message text.
 */
export async function runSignWalletChallenge(
  session: ChallengeWalletSession,
  identity: AppIdentity,
  challenge: WalletChallenge,
): Promise<SignedWalletChallenge> {
  const capabilities = await session.getCapabilities().catch(() => null)
  const nativeSiws = Boolean(capabilities?.features?.includes(SIWS_FEATURE))
  const chain = challenge.chainId as Chain

  if (nativeSiws) {
    const auth = await session.authorize({
      chain,
      identity,
      sign_in_payload: challenge,
    })
    const accounts = toAuthorizedAccounts(auth.accounts)
    const signInResult = auth.sign_in_result
    const selected = accounts.find((item) => item.addressBase64 === signInResult?.address) ?? accounts[0]
    if (!selected || !signInResult) {
      throw new Error('Wallet did not return a sign-in result.')
    }
    const encoder = new TextEncoder()
    return {
      address: selected.address,
      authorization: { accounts, authToken: auth.auth_token, selectedAccount: selected },
      signature: signInBytes(encoder.encode(signInResult.signature)),
      signedMessage: signInBytes(encoder.encode(signInResult.signed_message)),
    }
  }

  const auth = await session.authorize({
    chain,
    identity,
  })
  const accounts = toAuthorizedAccounts(auth.accounts)
  const selected = accounts[0]
  if (!selected) {
    throw new Error('No wallet account was authorized.')
  }
  const messageBytes = new TextEncoder().encode(signInMessageText(challenge, selected.address))
  const [signedPayload] = await session.signMessages({
    addresses: [selected.addressBase64],
    payloads: [messageBytes],
  })
  if (!signedPayload || signedPayload.length < 64) {
    throw new Error('Wallet returned an invalid signed message.')
  }
  const signature = signedPayload.slice(signedPayload.length - 64)
  const signedMessage = signedPayload.length > 64 ? signedPayload.slice(0, signedPayload.length - 64) : messageBytes

  return {
    address: selected.address,
    authorization: { accounts, authToken: auth.auth_token, selectedAccount: selected },
    signature,
    signedMessage,
  }
}
