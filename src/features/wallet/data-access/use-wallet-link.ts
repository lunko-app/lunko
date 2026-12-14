import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type SignInPayload } from '@/adapters/wallet'
import { useState } from 'react'
import { openPhoneStore } from '@/adapters/storage/phone-store'

import { IDENTITY_URI } from '@/core/config'
import { useAccount } from '@/features/account/data-access/account-store'
import {
  bindWallet,
  fetchSeekerIdentity,
  requestWalletChallenge,
  setSeekerBadge,
  unbindWallet,
  type WalletChallenge,
} from '@/features/account/data-access/edge-account'
import { useWalletChallengeSigner } from '@/features/wallet/data-access/use-wallet-challenge-signer'
import { checkWalletChallenge, LINK_WALLET_STATEMENT } from '@/features/wallet/util/sign-wallet-challenge-core'

// Linking a wallet to the account: the wallet signs a sign-in
// message that Edge issued (SIWS, always mainnet), the device key agrees, and Edge keeps
// "@name ↔ address". Edge never lists the address by name, so this phone remembers which address
// it linked. The Seeker badge appears only after the person's own tap and Edge's check.
// Before the wallet opens, the app checks Edge's sign-in text itself (our domain and address, mainnet,
// the link statement, fresh times): a text that is not the expected one is never signed, and the person
// sees the usual failure.

const storage = openPhoneStore('lunko-wallet-link')
const LINKED_KEY = 'linked'

export interface LinkedWallet {
  address: string
  boundAt: string
}

/** The address this phone linked to the account, if any (Edge never lists it by name). */
export function readLinked(): LinkedWallet | null {
  const raw = storage.getString(LINKED_KEY)
  if (!raw) return null
  try {
    const saved = JSON.parse(raw) as Partial<LinkedWallet>
    return typeof saved.address === 'string' && typeof saved.boundAt === 'string'
      ? { address: saved.address, boundAt: saved.boundAt }
      : null
  } catch {
    return null
  }
}

/** The SIWS input for the wallet: exactly Edge's fields, and no address, so the wallet names the account it picks. */
export function signInPayloadFrom(challenge: WalletChallenge): SignInPayload {
  return {
    chainId: challenge.chainId,
    domain: challenge.domain,
    expirationTime: challenge.expirationTime,
    issuedAt: challenge.issuedAt,
    nonce: challenge.nonce,
    statement: challenge.statement,
    uri: challenge.uri,
    version: challenge.version,
  }
}

/**
 * The wallet part went through or never started, but Edge did not finish the link. `challenge`:
 * Edge did not answer before the wallet opened; `bind`: the wallet signed, Edge refused or was away.
 */
export class WalletLinkUnfinished extends Error {
  readonly stage: 'challenge' | 'bind'
  constructor(stage: 'challenge' | 'bind', cause: unknown) {
    super(`wallet link unfinished at ${stage}`, { cause })
    this.name = 'WalletLinkUnfinished'
    this.stage = stage
  }
}

export function useWalletLink() {
  const signWalletChallenge = useWalletChallengeSigner()
  const account = useAccount()
  const handle = account.status === 'ready' ? account.profile.handle : null
  const queryClient = useQueryClient()
  const [linked, setLinked] = useState<LinkedWallet | null>(readLinked)
  const identityKey = ['seeker-identity', handle] as const

  const identity = useQuery({
    enabled: handle !== null,
    queryFn: ({ signal }) => fetchSeekerIdentity(handle as string, signal),
    queryKey: identityKey,
    staleTime: 60_000,
  })

  /** One wallet visit: the wallet approves the connection and signs the sign-in message. */
  const link = useMutation({
    mutationFn: async () => {
      const challenge = await requestWalletChallenge().catch((error: unknown) => {
        throw new WalletLinkUnfinished('challenge', error)
      })
      checkWalletChallenge(challenge, { identityUri: IDENTITY_URI, statement: LINK_WALLET_STATEMENT })
      const signed = await signWalletChallenge(challenge)
      const binding = await bindWallet(challenge, signed).catch((error: unknown) => {
        throw new WalletLinkUnfinished('bind', error)
      })
      const saved = { address: binding.address, boundAt: binding.boundAt }
      storage.set(LINKED_KEY, JSON.stringify(saved))
      setLinked(saved)
      return binding
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: identityKey }),
  })

  const badge = useMutation({
    mutationFn: (show: boolean) => setSeekerBadge(show),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: identityKey }),
  })

  const unlink = useMutation({
    mutationFn: async () => {
      await unbindWallet()
      storage.remove(LINKED_KEY)
      setLinked(null)
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: identityKey }),
  })

  return { badge, handle, identity, link, linked, unlink }
}
