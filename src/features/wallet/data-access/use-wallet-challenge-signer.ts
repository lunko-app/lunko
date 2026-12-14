import { transact, useMobileWallet } from '@/adapters/wallet'
import { useCallback } from 'react'

import type { SkrOwnershipProof, WalletChallenge } from '@/features/account/data-access/edge-account'
import { runSignWalletChallenge } from '@/features/wallet/util/sign-wallet-challenge-core'

/**
 * Signs an Edge SIWS challenge with runtime capability detection and saves local MWA auth. The wallet session
 * asks for the network the app's money runs in, so the saved authorization serves that network's payments.
 */
export function useWalletChallengeSigner() {
  const wallet = useMobileWallet()

  return useCallback(
    async (challenge: WalletChallenge): Promise<SkrOwnershipProof> => {
      const signed = await transact((session) =>
        runSignWalletChallenge(session, wallet.identity, challenge, {}, wallet.chain),
      )
      await wallet.store.persist(signed.authorization)
      return {
        address: signed.address,
        signature: signed.signature,
        signedMessage: signed.signedMessage,
      }
    },
    [wallet.chain, wallet.identity, wallet.store],
  )
}
