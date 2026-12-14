// The only module that imports @wallet-ui/react-native-kit and @solana-mobile/mobile-wallet-adapter-protocol.
// Screens and features talk only to src/adapters/wallet.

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

import { useMemo } from 'react'

import { assertCanHoldMoneyKeys, CURRENT_DEVICE_ROLE, type DeviceRole } from '@/core/device-role'

import { deriveMwaSignerDescriptor, type GetExplorerUrlProps, type InspectedWalletCapabilities } from './port'
import { announceWalletTrip, passSignGuard } from './sign-guard'

export const WalletProvider = KitMobileWalletProvider
export const MobileWalletProvider = KitMobileWalletProvider

type KitWallet = ReturnType<typeof kitUseMobileWallet>

/**
 * The wallet as screens use it: every signature passes the lock first (`passSignGuard`), and connecting announces
 * the trip to the wallet app. The rest is the wallet kit's own.
 */
export function useMobileWallet(): KitWallet {
  const wallet = kitUseMobileWallet()
  return useMemo<KitWallet>(
    () => ({
      ...wallet,
      connect: async () => {
        announceWalletTrip()
        return wallet.connect()
      },
      connectAnd: async (callback) => {
        announceWalletTrip()
        return wallet.connectAnd(callback)
      },
      getTransactionSigner: (address, minContextSlot) => {
        const signer = wallet.getTransactionSigner(address, minContextSlot)
        return {
          ...signer,
          signAndSendTransactions: async (transactions, config) => {
            await passSignGuard()
            return signer.signAndSendTransactions(transactions, config)
          },
        }
      },
      deauthorizeSession: async (session) => {
        announceWalletTrip()
        return wallet.deauthorizeSession(session)
      },
      sendTransaction: async (instructions) => {
        await passSignGuard()
        return wallet.sendTransaction(instructions)
      },
      sendTransactions: async (instructions) => {
        await passSignGuard()
        return wallet.sendTransactions(instructions)
      },
      signAndSendTransaction: async (transaction, minContextSlot) => {
        await passSignGuard()
        return wallet.signAndSendTransaction(transaction, minContextSlot)
      },
      signAndSendTransactions: async (transactions, minContextSlot) => {
        await passSignGuard()
        return wallet.signAndSendTransactions(transactions, minContextSlot)
      },
      signIn: async (payload) => {
        await passSignGuard()
        return wallet.signIn(payload)
      },
      signMessage: async (message) => {
        await passSignGuard()
        return wallet.signMessage(message)
      },
      signMessages: async (messages) => {
        await passSignGuard()
        return wallet.signMessages(messages)
      },
      signTransaction: async (transaction) => {
        await passSignGuard()
        return wallet.signTransaction(transaction)
      },
      signTransactions: async (transactions) => {
        await passSignGuard()
        return wallet.signTransactions(transactions)
      },
    }),
    [wallet],
  )
}
export const useWallet = useMobileWallet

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
  announceWalletTrip()
  return kitTransact(callback)
}

/** A wallet session for challenge signing (linking a wallet); the trip to the wallet app is announced first. */
export const transact: typeof kitTransact = (callback) => {
  announceWalletTrip()
  return kitTransact(callback)
}

/**
 * Reads runtime capabilities directly from the wallet on the phone without requiring prior
 * authorization.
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
