import { type Address, getAddressCodec, getBase64Encoder } from '@solana/kit'

import type {
  AppIdentity,
  Base64EncodedAddress,
  SignInPayload,
  WalletAccountIcon,
  WalletChainId,
} from '@/adapters/wallet'
import type { SkrOwnershipProof, WalletChallenge } from '@/features/account/data-access/edge-account'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { signInBytes } from '@/features/wallet/util/sign-in-bytes'

const SIWS_FEATURE = 'solana:signInWithSolana'

/** Every sign-in Edge issues names mainnet, whichever network the app shows. */
export const SIGN_IN_CHAIN_ID = 'solana:mainnet'

/**
 * Whether the first wallet connection also links the wallet to the @name, in one wallet visit. Only when the
 * app's money runs in the network the sign-in names: in Practice money the wallet is set to another network,
 * so the connection asks for that network alone and the link is the wallet card's own step.
 */
export function linkJoinsConnect(sessionChain: string): boolean {
  return sessionChain === SIGN_IN_CHAIN_ID
}
const SIGN_IN_VERSION = '1'
/** The statement of the sign-in that links a wallet to the account. */
export const LINK_WALLET_STATEMENT = 'Link this wallet to your LUNKO account.'
/** The statement of the Seeker check and the `.skr` proof, for one @name. */
const SEEKER_STATEMENT = /^Verify Seeker for @[a-z0-9_]{4,20} on LUNKO\. This is a signature, not a transfer\.$/
/**
 * How far the issue time may be from this phone's clock. Edge checks the real times itself, so this
 * only stops a text whose times make no sense: a phone with a wrong clock can still link its wallet.
 */
const CLOCK_SLACK_MS = 24 * 60 * 60 * 1000
/** A sign-in is short-lived (Edge gives it ten minutes); a longer life is not ours. */
const MAX_LIFETIME_MS = 60 * 60 * 1000
/** A nonce as "Sign in with Solana" defines it: letters and digits, at least eight. Edge checks its own. */
const NONCE = /^[A-Za-z0-9]{8,128}$/
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
/** One line of text: no line breaks and no other control characters. */
const NOT_ONE_LINE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
/** The text has exactly this many lines, as Edge builds it. */
const SIGN_IN_LINES = 11

/**
 * The sign-in text Edge sent is not the one this app expects: the wallet is not asked to sign it.
 * The person sees the same failure as for any other unfinished sign-in.
 */
export class WalletChallengeRefused extends Error {
  constructor(reason: string) {
    super(`sign-in text refused: ${reason}`)
    this.name = 'WalletChallengeRefused'
  }
}

export interface ChallengeExpectation {
  /** The app's identity address (an https origin); the sign-in domain is its host. */
  readonly identityUri: string
  /** The exact statement, when the caller knows which sign-in it asked for. */
  readonly statement?: string
  /** This phone's clock, in milliseconds. */
  readonly now?: number
}

function hostOf(origin: string): string {
  const match = /^https:\/\/([^/?#@]+)\/?$/i.exec(origin)
  if (!match) throw new WalletChallengeRefused('the app has no https identity address')
  return match[1].toLowerCase()
}

/**
 * Checks Edge's sign-in fields against what this app expects before any wallet sees them: our domain
 * and address, mainnet, the version, a nonce of letters and digits, the expected statement, an issue
 * time within a day of this phone's clock and a short life, every field one line. Throws
 * WalletChallengeRefused on the first mismatch.
 */
export function checkWalletChallenge(challenge: WalletChallenge, expected: ChallengeExpectation): void {
  const now = expected.now ?? Date.now()
  const origin = expected.identityUri.replace(/\/$/, '')
  const fields = [
    challenge.domain,
    challenge.statement,
    challenge.uri,
    challenge.version,
    challenge.chainId,
    challenge.nonce,
    challenge.issuedAt,
    challenge.expirationTime,
  ]
  if (fields.some((field) => typeof field !== 'string' || field === '' || NOT_ONE_LINE.test(field))) {
    throw new WalletChallengeRefused('a field is missing or is not one line')
  }
  if (challenge.domain !== hostOf(origin)) throw new WalletChallengeRefused('another domain')
  if (challenge.uri !== origin) throw new WalletChallengeRefused('another address')
  if (challenge.version !== SIGN_IN_VERSION) throw new WalletChallengeRefused('another version')
  if (challenge.chainId !== SIGN_IN_CHAIN_ID) throw new WalletChallengeRefused('another network')
  if (!NONCE.test(challenge.nonce)) throw new WalletChallengeRefused('another nonce shape')
  const statementOk =
    expected.statement !== undefined
      ? challenge.statement === expected.statement
      : challenge.statement === LINK_WALLET_STATEMENT || SEEKER_STATEMENT.test(challenge.statement)
  if (!statementOk) throw new WalletChallengeRefused('another statement')
  if (!ISO_TIME.test(challenge.issuedAt) || !ISO_TIME.test(challenge.expirationTime)) {
    throw new WalletChallengeRefused('a time is not in the expected format')
  }
  const issuedAt = Date.parse(challenge.issuedAt)
  const expiresAt = Date.parse(challenge.expirationTime)
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt))
    throw new WalletChallengeRefused('a time does not read')
  if (Math.abs(issuedAt - now) > CLOCK_SLACK_MS) throw new WalletChallengeRefused('issued too far from now')
  if (expiresAt <= issuedAt || expiresAt - issuedAt > MAX_LIFETIME_MS) {
    throw new WalletChallengeRefused('another lifetime')
  }
}

/** The text the wallet signs for `address`, after the same check; it has exactly Edge's lines. */
export function checkedSignInText(challenge: WalletChallenge, address: string, expected: ChallengeExpectation): string {
  checkWalletChallenge(challenge, expected)
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) throw new WalletChallengeRefused('not a wallet address')
  const text = signInMessageText(challenge, address)
  if (text.split('\n').length !== SIGN_IN_LINES) throw new WalletChallengeRefused('extra lines')
  return text
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index])
}

export interface ChallengeRawAccount {
  readonly address: Base64EncodedAddress
  readonly icon?: WalletAccountIcon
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
    chain?: WalletChainId
    identity: AppIdentity
    sign_in_payload?: SignInPayload
  }): Promise<ChallengeAuthorizationResult>
  signMessages(params: { addresses: Base64EncodedAddress[]; payloads: Uint8Array[] }): Promise<Uint8Array[]>
}

export interface AuthorizedWalletAccount {
  readonly address: Address
  readonly addressBase64: Base64EncodedAddress
  readonly icon?: WalletAccountIcon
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
 * Signs an Edge SIWS challenge in one MWA session with runtime capability detection:
 * wallets advertising `solana:signInWithSolana` receive `sign_in_payload` inside `authorize`;
 * wallets without native SIWS (including legacy MWA 1.0 wallets) receive a clean `authorize` followed
 * by `signMessages` with standard base64 over the canonical SIWS message text.
 *
 * The fields are checked first (checkWalletChallenge, against the identity address the wallet is shown),
 * so a text that is not ours never reaches the wallet; what the wallet signed must then be exactly the
 * expected text for the account it signed with.
 *
 * `sessionChain` is the network the app's money runs in, and the wallet session asks for that network. When it
 * is not the one the sign-in names (Practice money), the wallet signs the same text as a message: a signature
 * over a text does not depend on a network, and a wallet set to devnet refuses a session or a native sign-in
 * that asks for mainnet.
 */
export async function runSignWalletChallenge(
  session: ChallengeWalletSession,
  identity: AppIdentity,
  challenge: WalletChallenge,
  expected: Omit<ChallengeExpectation, 'identityUri'> = {},
  sessionChain: string = challenge.chainId,
): Promise<SignedWalletChallenge> {
  const expectation: ChallengeExpectation = { ...expected, identityUri: identity.uri ?? '' }
  checkWalletChallenge(challenge, expectation)
  const chain = sessionChain as WalletChainId
  const sameNetwork = sessionChain === challenge.chainId
  const capabilities = sameNetwork ? await session.getCapabilities().catch(() => null) : null
  const nativeSiws = Boolean(capabilities?.features?.includes(SIWS_FEATURE))

  if (nativeSiws) {
    const auth = await session.authorize({
      chain,
      identity,
      sign_in_payload: challenge,
    })
    const accounts = toAuthorizedAccounts(auth.accounts)
    const signInResult = auth.sign_in_result
    const selected = accounts.find((item) => item.addressBase64 === signInResult?.address)
    if (!selected || !signInResult) {
      throw new Error('Wallet did not return a sign-in result.')
    }
    const encoder = new TextEncoder()
    const signedMessage = signInBytes(encoder.encode(signInResult.signed_message))
    const text = checkedSignInText(challenge, selected.address, expectation)
    if (!sameBytes(signedMessage, encoder.encode(text))) {
      throw new WalletChallengeRefused('the wallet signed another text')
    }
    return {
      address: selected.address,
      authorization: { accounts, authToken: auth.auth_token, selectedAccount: selected },
      signature: signInBytes(encoder.encode(signInResult.signature)),
      signedMessage,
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
  const messageBytes = new TextEncoder().encode(checkedSignInText(challenge, selected.address, expectation))
  const [signedPayload] = await session.signMessages({
    addresses: [selected.addressBase64],
    payloads: [messageBytes],
  })
  if (!signedPayload || signedPayload.length < 64) {
    throw new Error('Wallet returned an invalid signed message.')
  }
  const signature = signedPayload.slice(signedPayload.length - 64)
  const signedMessage = signedPayload.length > 64 ? signedPayload.slice(0, signedPayload.length - 64) : messageBytes
  if (!sameBytes(signedMessage, messageBytes)) {
    throw new WalletChallengeRefused('the wallet signed another text')
  }

  return {
    address: selected.address,
    authorization: { accounts, authToken: auth.auth_token, selectedAccount: selected },
    signature,
    signedMessage,
  }
}
