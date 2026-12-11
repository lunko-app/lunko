import { transact, useMobileWallet } from '@wallet-ui/react-native-kit'
import { useCallback } from 'react'

import type { SkrOwnershipProof, WalletChallenge } from '@/features/account/data-access/edge-account'
import { runSignWalletChallenge } from '@/features/wallet/util/sign-wallet-challenge-core'

/** Signs an Edge SIWS challenge with runtime capability detection (DECISIONS A-06) and saves local MWA auth. */
export function useWalletChallengeSigner() {
  const wallet = useMobileWallet()

  return useCallback(
    async (challenge: WalletChallenge): Promise<SkrOwnershipProof> => {
      const signed = await transact((session) => runSignWalletChallenge(session, wallet.identity, challenge))
      await wallet.store.persist(signed.authorization)
      return {
        address: signed.address,
        signature: signed.signature,
        signedMessage: signed.signedMessage,
      }
    },
    [wallet.identity, wallet.store],
  )
}
