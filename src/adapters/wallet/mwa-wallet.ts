// The only module that imports @wallet-ui/react-native-kit and @solana-mobile/mobile-wallet-adapter-protocol.
// Screens and features talk only to src/adapters/wallet (DECISIONS A-02, A-06).

import { transact as rawMwaTransact } from '@solana-mobile/mobile-wallet-adapter-protocol'
import {
  createSolanaDevnet as kitCreateSolanaDevnet,
  createSolanaLocalnet as kitCreateSolanaLocalnet,
  createSolanaMainnet as kitCreateSolanaMainnet,
  createSolanaTestnet as kitCreateSolanaTestnet,
  getExplorerUrl as kitGetExplorerUrl,
  MobileWalletProvider as KitMobileWalletProvider,
  transact as kitTransact,
  useMobileWallet as kitUseMobileWallet,
} from '@wallet-ui/react-native-kit'

import { assertCanHoldMoneyKeys, CURRENT_DEVICE_ROLE, type DeviceRole } from '@/core/device-role'

import { deriveMwaSignerDescriptor, type GetExplorerUrlProps, type InspectedWalletCapabilities } from './port'

export const WalletProvider = KitMobileWalletProvider
export const MobileWalletProvider = KitMobileWalletProvider

export const useWallet = kitUseMobileWallet
export const useMobileWallet = kitUseMobileWallet

export const createSolanaDevnet = kitCreateSolanaDevnet
export const createSolanaLocalnet = kitCreateSolanaLocalnet
export const createSolanaMainnet = kitCreateSolanaMainnet
export const createSolanaTestnet = kitCreateSolanaTestnet

export function getExplorerUrl(props: GetExplorerUrlProps): string {
  return kitGetExplorerUrl(props)
}

export type KitWalletSession = Parameters<Parameters<typeof kitTransact>[0]>[0]

/**
 * Runs a Mobile Wallet Adapter session through the wallet port. On a desktop/extension companion
 * (`companion_no_money_keys`), local MWA spend sessions are rejected by the device-role guard.
 */
export async function transactWithWallet<T>(
  callback: (wallet: KitWalletSession) => Promise<T>,
  options: { readonly deviceRole?: DeviceRole; readonly requiresMoneyKey?: boolean } = {},
): Promise<T> {
  const role = options.deviceRole ?? CURRENT_DEVICE_ROLE
  if (options.requiresMoneyKey) {
    assertCanHoldMoneyKeys(role, 'local_mwa_spend')
  }
  return kitTransact(callback)
}

/** Alias preserving drop-in compatibility for challenge signing through the wallet adapter. */
export const transact = kitTransact

/**
 * Reads runtime capabilities directly from the wallet on the phone without requiring prior
 * authorization (DECISIONS A-06 rule 2).
 */
export async function inspectMobileWalletCapabilities(): Promise<InspectedWalletCapabilities> {
  const capabilities = await rawMwaTransact((wallet) => wallet.getCapabilities())
  const features = [...capabilities.features]
  const descriptor = deriveMwaSignerDescriptor(capabilities)
  return {
    declared: {
      'solana:cloneAuthorization': features.includes('solana:cloneAuthorization'),
      'solana:signAndSendTransaction':
        capabilities.supports_sign_and_send_transactions || features.includes('solana:signAndSendTransaction'),
      'solana:signInWithSolana': features.includes('solana:signInWithSolana'),
      'solana:signTransactions': features.includes('solana:signTransactions'),
    },
    descriptor,
    features,
    maxMessages: capabilities.max_messages_per_request,
    maxTransactions: capabilities.max_transactions_per_request,
    transactionVersions: capabilities.supported_transaction_versions.map(String),
  }
}
