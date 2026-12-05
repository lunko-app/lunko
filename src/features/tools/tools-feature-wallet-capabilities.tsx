import { transact } from '@solana-mobile/mobile-wallet-adapter-protocol'
import { useMutation } from '@tanstack/react-query'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Text, View } from 'react-native'

import { ToolsUiStatusAlert } from '@/features/tools/ui/tools-ui-status-alert'
import { formatError } from '@/features/wallet/util/format-error'

// The features the wallet check records for every wallet on the phone.
const KEY_FEATURES = [
  { id: 'solana:signAndSendTransaction', label: 'Sign and send a transaction' },
  { id: 'solana:signTransactions', label: 'Sign transactions only' },
  {
    id: 'solana:signInWithSolana',
    label: 'Sign in with Solana',
    whenMissing: 'Sign-in still works: the wallet is asked to sign a message instead.',
  },
  { id: 'solana:cloneAuthorization', label: 'Share the authorization' },
] as const

type FeatureId = (typeof KEY_FEATURES)[number]['id']

type WalletCapabilities = {
  declared: Record<FeatureId, boolean>
  features: string[]
  maxMessages: number
  maxTransactions: number
  transactionVersions: string[]
}

// Asking for capabilities needs no authorization, so it works before the wallet is connected.
// The feature list names only optional features. Signing and sending is mandatory in protocol 2.0,
// so wallets leave it out and the adapter library reports it in supports_sign_and_send_transactions;
// for wallets on the older protocol the library fills in both from the wallet's own answer.
async function readWalletCapabilities(): Promise<WalletCapabilities> {
  const capabilities = await transact((wallet) => wallet.getCapabilities())
  const features = [...capabilities.features]
  return {
    declared: {
      'solana:cloneAuthorization': features.includes('solana:cloneAuthorization'),
      'solana:signAndSendTransaction':
        capabilities.supports_sign_and_send_transactions || features.includes('solana:signAndSendTransaction'),
      'solana:signInWithSolana': features.includes('solana:signInWithSolana'),
      'solana:signTransactions': features.includes('solana:signTransactions'),
    },
    features,
    maxMessages: capabilities.max_messages_per_request,
    maxTransactions: capabilities.max_transactions_per_request,
    transactionVersions: capabilities.supported_transaction_versions.map(String),
  }
}

function yesNo(value: boolean) {
  return value ? 'yes' : 'no'
}

/** Device check: which signing features each wallet on the phone declares. */
export function ToolsFeatureWalletCapabilities() {
  const { data, error, isPending, mutate } = useMutation({
    mutationFn: readWalletCapabilities,
    onSuccess: (result) => {
      console.log(
        `[S-6] wallet capabilities: ` +
          KEY_FEATURES.map((feature) => `${feature.label.toLowerCase()} ${yesNo(result.declared[feature.id])}`).join(
            ', ',
          ) +
          `; max ${result.maxTransactions} transactions and ${result.maxMessages} messages per request; ` +
          `transaction versions ${result.transactionVersions.join(', ') || 'none'}; ` +
          `declared features ${result.features.join(', ') || 'none'}`,
      )
    },
  })

  return (
    <Card className="w-full gap-3 p-4">
      <Card.Body className="gap-4">
        <View className="gap-1">
          <Card.Title className="text-xl font-bold">Wallet capabilities</Card.Title>
          <Card.Description className="leading-relaxed">
            Ask a wallet what it can sign. Pick one wallet each time and note which one it was.
          </Card.Description>
        </View>
        {data ? (
          <View className="gap-2">
            {KEY_FEATURES.map((feature) => {
              const declared = data.declared[feature.id]
              return (
                <View className="gap-1" key={feature.id}>
                  <View className="flex-row items-center justify-between gap-3">
                    <Text className="flex-1 text-base text-neutral-900 dark:text-white">{feature.label}</Text>
                    <Text
                      className={
                        declared
                          ? 'text-sm font-semibold text-green-700'
                          : 'text-sm text-neutral-500 dark:text-neutral-400'
                      }
                    >
                      {declared ? 'Yes' : 'No'}
                    </Text>
                  </View>
                  {!declared && 'whenMissing' in feature ? (
                    <Text className="text-xs text-neutral-500 dark:text-neutral-400">{feature.whenMissing}</Text>
                  ) : null}
                </View>
              )
            })}
            <Text className="text-xs text-neutral-500 dark:text-neutral-400">
              Up to {data.maxTransactions} transactions and {data.maxMessages} messages per request · transaction
              versions {data.transactionVersions.join(', ') || 'none'}
            </Text>
            <Text className="text-xs text-neutral-500 dark:text-neutral-400" selectable>
              {data.features.join('\n') || 'No optional features declared'}
            </Text>
          </View>
        ) : null}
        {error ? (
          <ToolsUiStatusAlert description={formatError(error)} status="danger" title="The wallet did not answer" />
        ) : null}
        <Button isDisabled={isPending} variant="outline" onPress={() => mutate()}>
          {isPending ? 'Waiting for the wallet...' : 'Ask a wallet'}
        </Button>
      </Card.Body>
    </Card>
  )
}
