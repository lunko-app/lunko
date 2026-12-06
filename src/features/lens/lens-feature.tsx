import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { Button } from 'heroui-native/button'
import { Input } from 'heroui-native/input'
import { useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'

import { MIA_INBOX } from '@/core/config'
import { $cardForMia } from '@/features/chats/data-access/card-for-mia'
import { ChatUiLivingCard } from '@/features/chats/ui/chat-ui-living-card'
import { classifyAddresses } from '@/features/lens/data-access/classify-addresses'
import { $lensShare } from '@/features/lens/data-access/lens-share'
import { LensUiScanner } from '@/features/lens/ui/lens-ui-scanner'
import { type LensInput, readLensInput } from '@/features/lens/util/lens-input'
import { appRunningMs } from '@/features/lens/util/startup-timing'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiNotice } from '@/features/shell/ui/shell-ui-notice'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

// The Lens (UX_FLOWS F-04, S-05, S-06): a share from another app, a pasted text and a scanned QR code
// are read the same way, on the phone, and open the same Living Card.

type Source = 'share' | 'paste' | 'qr'

interface Reading {
  /** A new number for every input, so that a new input starts from its first token. */
  id: number
  input: LensInput
  source: Source
  /** performance.now() when a share reached the app (shares only), for the S-4 timing line. */
  receivedAt?: number
}

/** Device check S-4 (T-015, T-030): how fast a share becomes a screen. Timings only, never the shared text. */
function logShareTiming(step: string, receivedAt: number) {
  const running = appRunningMs(receivedAt)
  console.log(
    `[S-4] lens: ${step} ${Math.round(performance.now() - receivedAt)} ms after the share arrived` +
      (running === null ? '' : `; the app had been running ${running} ms`),
  )
}

export function LensFeature() {
  const { tintColor } = useTheme()
  const [draft, setDraft] = useState('')
  const [reading, setReading] = useState<Reading | null>(null)
  const [scanning, setScanning] = useState(false)
  const nextId = useRef(1)

  function open(text: string, source: Exclude<Source, 'share'>) {
    setScanning(false)
    setReading({ id: nextId.current++, input: readLensInput(text), source })
  }

  // A share from another app replaces what was on the screen; it is taken once. The shared text
  // itself is not shown.
  useEffect(
    () =>
      $lensShare.subscribe((share) => {
        if (!share) return
        $lensShare.set(null)
        setScanning(false)
        setReading({
          id: nextId.current++,
          input: readLensInput(share.text),
          receivedAt: share.receivedAt,
          source: 'share',
        })
      }),
    [],
  )

  useEffect(() => {
    const receivedAt = reading?.receivedAt
    if (receivedAt === undefined) return
    // The next frame is when the Lens with the shared input is on the display.
    const frame = requestAnimationFrame(() => logShareTiming('screen shown', receivedAt))
    return () => cancelAnimationFrame(frame)
  }, [reading])

  return (
    <ShellUiPage contentClassName="gap-4">
      <View className="gap-3">
        <Input
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(value) => {
            // A paste arrives in one change and opens at once; typed text waits for the keyboard's Go.
            const pasted = value.length - draft.length > 1
            setDraft(value)
            if (pasted && readLensInput(value).kind !== 'nothing') open(value, 'paste')
          }}
          onSubmitEditing={() => open(draft, 'paste')}
          placeholder="Paste a token address or a link"
          returnKeyType="go"
          value={draft}
        />
        {scanning ? null : (
          <Button variant="outline" onPress={() => setScanning(true)}>
            <View className="flex-row items-center justify-center gap-2">
              <Ionicons color={tintColor} name="qr-code-outline" size={18} />
              <Button.Label>Scan a QR code</Button.Label>
            </View>
          </Button>
        )}
      </View>

      {scanning ? (
        <LensUiScanner onClose={() => setScanning(false)} onScanned={(data) => open(data, 'qr')} />
      ) : reading ? (
        <LensResult key={reading.id} reading={reading} />
      ) : (
        <Text className="text-center text-sm leading-5 text-neutral-600 dark:text-neutral-400">
          Seen a token in Telegram, X or any app? Share it to LUNKO, paste its address here or scan its QR code.
        </Text>
      )}
    </ShellUiPage>
  )
}

function LensResult({ reading }: { reading: Reading }) {
  const { input } = reading
  switch (input.kind) {
    case 'addresses':
      return <LensTokens addresses={input.addresses} receivedAt={reading.receivedAt} />
    case 'pool':
      return (
        <ShellUiNotice
          description="A pool page carries the pool's address, not the token's. Paste the token's contract address."
          status="warning"
          title="This link is a trading pool"
        />
      )
    case 'ticker':
      return (
        <ShellUiNotice
          description="Paste the contract address to open the right one."
          status="warning"
          title={`Many tokens are called $${input.symbol}`}
        />
      )
    case 'nothing':
      return <ShellUiNotice description="Paste the token's contract address." status="warning" title="Nothing found" />
  }
}

function LensTokens({ addresses, receivedAt }: { addresses: string[]; receivedAt?: number }) {
  const router = useRouter()
  const [index, setIndex] = useState(0)
  // The chain tells a token from a wallet before a card opens (market data is mainnet, H-04).
  const kinds = useQuery({
    queryFn: () => classifyAddresses(addresses),
    queryKey: ['lens-kinds', ...addresses],
    retry: 1,
    staleTime: 5 * 60_000,
  })

  useEffect(() => {
    if (receivedAt !== undefined && kinds.isSuccess) logShareTiming('token found', receivedAt)
  }, [kinds.isSuccess, receivedAt])

  if (kinds.isPending) {
    return (
      <View className="flex-row items-center gap-2 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-700">
        <Ionicons color="#0EA5E9" name="sparkles-outline" size={16} />
        <Text className="text-sm text-sky-700 dark:text-sky-300">Lunko is thinking…</Text>
      </View>
    )
  }
  if (kinds.isError) {
    // What was pasted stays in the field, so trying again needs no new paste.
    return (
      <View className="gap-3">
        <ShellUiNotice
          description="Check your internet connection and try again."
          status="warning"
          title="The Lens needs the internet"
        />
        <Button variant="outline" onPress={() => void kinds.refetch()}>
          Try again
        </Button>
      </View>
    )
  }

  const mints = [...new Set(kinds.data.flatMap((kind) => (kind.kind === 'token' ? [kind.mint] : [])))]
  const mint = mints[index % Math.max(mints.length, 1)]
  if (!mint) {
    const empty = kinds.data.every((kind) => kind.kind === 'empty')
    return empty ? (
      <ShellUiNotice
        description="Check the address and paste it again."
        status="warning"
        title="Nothing is at this address"
      />
    ) : (
      <ShellUiNotice
        description="Paste the token's contract address."
        status="warning"
        title="This address is not a token"
      />
    )
  }

  return (
    <View className="gap-3">
      <ChatUiLivingCard layout="screen" mint={mint} />
      {mints.length > 1 ? (
        <View className="flex-row items-center justify-between gap-3">
          <Text className="flex-1 text-sm text-neutral-600 dark:text-neutral-400">
            Token {index + 1} of {mints.length} found here
          </Text>
          <Button size="sm" variant="outline" onPress={() => setIndex((value) => (value + 1) % mints.length)}>
            Next token
          </Button>
        </View>
      ) : null}
      {MIA_INBOX ? (
        <Button
          onPress={() => {
            // Mia's chat sends the card once it is open; the message carries only the address (A-10).
            $cardForMia.set(mint)
            router.navigate('/chats/mia', { withAnchor: true })
          }}
        >
          Send to Mia
        </Button>
      ) : null}
    </View>
  )
}
