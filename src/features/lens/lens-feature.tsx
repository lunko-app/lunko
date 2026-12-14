import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Image, type ImageSourcePropType, StyleSheet, TextInput, View } from 'react-native'

import { MIA_INBOX } from '@/core/config'
import { EdgeUnreachableError } from '@/features/account/data-access/edge-account'
import { $cardForMia } from '@/features/chats/data-access/card-for-mia'
import { ChatUiLivingCard } from '@/features/chats/ui/chat-ui-living-card'
import { classifyAddresses } from '@/features/lens/data-access/classify-addresses'
import { $lensShare } from '@/features/lens/data-access/lens-share'
import { LENS_COPY, type LensCopy } from '@/features/lens/lens-copy'
import { LensUiScanner } from '@/features/lens/ui/lens-ui-scanner'
import { type LensInput, readLensInput } from '@/features/lens/util/lens-input'
import { appRunningMs } from '@/features/lens/util/startup-timing'
import { useLunkoPosition } from '@/features/my-lunko/data-access/features-store'
import {
  hideScreenBlock,
  moveScreenBlock,
  useRearrangeMode,
  useResolvedBar,
  useScreenBlocks,
} from '@/features/my-lunko/data-access/layout-store'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { blockTitleFor, RearrangeBlockFrame, RearrangeTopBar } from '@/features/my-lunko/ui/rearrange-chrome'
import { canHideScreenBlock, type LunkoBlockId } from '@/features/my-lunko/util/layout'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Card, Screen } from '@/ui/surface'
import { HeaderMenuButton } from '@/ui/tab-bar'
import { Txt, textStyle } from '@/ui/text'

// The Lens: a share from another app, a pasted text and a scanned QR code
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

/** How fast a share becomes a screen, in a development build. Timings only, never the shared text. */
function logShareTiming(step: string, receivedAt: number) {
  if (!__DEV__) return
  const running = appRunningMs(receivedAt)
  console.log(
    `[share] lens: ${step} ${Math.round(performance.now() - receivedAt)} ms after the share arrived` +
      (running === null ? '' : `; the app had been running ${running} ms`),
  )
}

const LUNKO_STILL = require('../../../assets/images/lunko/lunko_still_market_calm_1024_v0.2.png') as ImageSourcePropType

export function LensFeature() {
  const copy = useCopy(LENS_COPY)
  const myCopy = useCopy(MY_LUNKO_COPY)
  const lunkoPosition = useLunkoPosition()
  const resolvedBar = useResolvedBar()
  const rearrangeMode = useRearrangeMode()
  const screenBlocks = useScreenBlocks()
  const showHeaderMenu = resolvedBar.menuInHeader && (resolvedBar.barHidden || resolvedBar.placement !== 'top')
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

  const visibleBlocks = screenBlocks.lunkoOrder.filter((blockId) => {
    if (screenBlocks.lunkoHidden.includes(blockId)) return false
    if (blockId === 'lens') return true
    return rearrangeMode || (!scanning && !reading)
  })

  function renderLunkoBlockContent(blockId: LunkoBlockId) {
    if (blockId === 'lens') {
      return (
        <View style={styles.top}>
          <LensField
            copy={copy}
            onChange={(value) => {
              // A paste arrives in one change and opens at once; typed text waits for the keyboard's Go.
              const pasted = value.length - draft.length > 1
              setDraft(value)
              if (pasted && readLensInput(value).kind !== 'nothing') open(value, 'paste')
            }}
            onClear={() => setDraft('')}
            onSubmit={() => open(draft, 'paste')}
            value={draft}
          />
          {scanning ? null : (
            <Button icon="scan" kind="secondary" onPress={() => setScanning(true)}>
              {copy.scanQr}
            </Button>
          )}
          {!rearrangeMode && scanning ? (
            <LensUiScanner onClose={() => setScanning(false)} onScanned={(data) => open(data, 'qr')} />
          ) : !rearrangeMode && reading ? (
            <LensResult copy={copy} key={reading.id} lunkoOff={lunkoPosition === 'off'} reading={reading} />
          ) : null}
        </View>
      )
    }

    return lunkoPosition === 'off' ? (
      <Txt align="center" style={styles.hint} tone="secondary" variant="subhead">
        {copy.hint}
      </Txt>
    ) : (
      <Card level={1} style={styles.helperCard}>
        <Image
          accessibilityIgnoresInvertColors
          accessible={false}
          // The still is 1024 px and drawn at 64: Android decodes it at the size it is drawn.
          resizeMethod="resize"
          resizeMode="contain"
          source={LUNKO_STILL}
          style={styles.helperMascot}
        />
        <Txt style={styles.flex} tone="secondary" variant="subhead">
          {copy.hint}
        </Txt>
      </Card>
    )
  }

  return (
    <Screen
      accessory={!rearrangeMode && showHeaderMenu ? <HeaderMenuButton /> : undefined}
      header={rearrangeMode ? <RearrangeTopBar /> : undefined}
      title={rearrangeMode ? undefined : copy.title}
    >
      {visibleBlocks.map((blockId, index) => {
        const content = renderLunkoBlockContent(blockId)
        if (!rearrangeMode) return <View key={blockId}>{content}</View>
        return (
          <RearrangeBlockFrame
            canHide={canHideScreenBlock('lunko', blockId)}
            canMoveDown={index < visibleBlocks.length - 1}
            canMoveUp={index > 0}
            key={blockId}
            label={blockTitleFor('lunko', blockId, { lensCopy: copy, myCopy })}
            onHide={() => hideScreenBlock('lunko', blockId)}
            onMoveDown={() => moveScreenBlock('lunko', blockId, 1)}
            onMoveUp={() => moveScreenBlock('lunko', blockId, -1)}
          >
            {content}
          </RearrangeBlockFrame>
        )
      })}
    </Screen>
  )
}

function LensField({
  copy,
  onChange,
  onClear,
  onSubmit,
  value,
}: {
  copy: LensCopy
  onChange: (value: string) => void
  onClear: () => void
  onSubmit: () => void
  value: string
}) {
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  return (
    <View
      style={[
        styles.field,
        { backgroundColor: palette.surface, borderColor: focused ? palette.accent : palette.border },
      ]}
    >
      <Icon color={focused ? palette.accentText : palette.text3} name="magnifying-glass" size={20} />
      <TextInput
        accessibilityLabel={copy.placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        onBlur={() => setFocused(false)}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onSubmitEditing={onSubmit}
        placeholder={copy.placeholder}
        placeholderTextColor={palette.text3}
        returnKeyType="go"
        selectionColor={palette.accent}
        style={[styles.input, textStyle('body', 500), { color: palette.text }]}
        value={value}
      />
      {value ? <IconButton accessibilityLabel={copy.clear} icon="x" onPress={onClear} /> : null}
    </View>
  )
}

/** Why the Lens cannot open a card: what happened in the title, what to do under it. */
function LensNotice({
  body,
  children,
  icon = 'warning-circle',
  title,
}: {
  body: string
  children?: ReactNode
  icon?: IconName
  title: string
}) {
  const palette = usePalette()
  return (
    <Card style={styles.notice}>
      <Icon color={palette.mood.caution.text} filled name={icon} size={28} />
      <Txt variant="title3">{title}</Txt>
      <Txt tone="secondary" variant="body">
        {body}
      </Txt>
      {children}
    </Card>
  )
}

function LensResult({ copy, lunkoOff, reading }: { copy: LensCopy; lunkoOff: boolean; reading: Reading }) {
  const { input } = reading
  switch (input.kind) {
    case 'addresses':
      return <LensTokens addresses={input.addresses} copy={copy} lunkoOff={lunkoOff} receivedAt={reading.receivedAt} />
    case 'pool':
      return <LensNotice body={copy.poolBody} title={copy.poolTitle} />
    case 'ticker':
      return <LensNotice body={copy.tickerBody} title={copy.tickerTitle(input.symbol)} />
    case 'nothing':
      return <LensNotice body={copy.nothingBody} title={copy.nothingTitle} />
  }
}

function LensTokens({
  addresses,
  copy,
  lunkoOff,
  receivedAt,
}: {
  addresses: string[]
  copy: LensCopy
  lunkoOff: boolean
  receivedAt?: number
}) {
  const router = useRouter()
  const palette = usePalette()
  const [index, setIndex] = useState(0)
  // The chain tells a token from a wallet before a card opens (market data is mainnet).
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
    const label = lunkoOff ? copy.thinking.replace(/^Lunko\s+/i, '') : copy.thinking
    return (
      <Card level={1} style={styles.thinking}>
        <Icon color={palette.accentText} filled name="sparkle" size={20} />
        <Txt tone="secondary" variant="subhead">
          {label}
        </Txt>
      </Card>
    )
  }
  if (kinds.isError) {
    // Edge out of reach is the phone being offline; an answer with an error status is the
    // service's. What was pasted stays in the field for the retry.
    const offline = kinds.error instanceof EdgeUnreachableError
    return (
      <LensNotice
        body={offline ? copy.offlineBody : copy.failedBody}
        title={offline ? copy.offlineTitle : copy.failedTitle}
      >
        <Button icon="arrow-clockwise" kind="secondary" onPress={() => void kinds.refetch()}>
          {copy.tryAgain}
        </Button>
      </LensNotice>
    )
  }

  const mints = [...new Set(kinds.data.flatMap((kind) => (kind.kind === 'token' ? [kind.mint] : [])))]
  const mint = mints[index % Math.max(mints.length, 1)]
  if (!mint) {
    const empty = kinds.data.every((kind) => kind.kind === 'empty')
    return empty ? (
      <LensNotice body={copy.emptyBody} title={copy.emptyTitle} />
    ) : (
      <LensNotice body={copy.notTokenBody} title={copy.notTokenTitle} />
    )
  }

  return (
    <View style={styles.tokens}>
      <ChatUiLivingCard layout="screen" mint={mint} />
      {mints.length > 1 ? (
        <View style={styles.next}>
          <Txt style={styles.flex} tone="secondary" variant="subhead">
            {copy.tokenOf(index + 1, mints.length)}
          </Txt>
          <Button kind="secondary" onPress={() => setIndex((value) => (value + 1) % mints.length)} size="small">
            {copy.nextToken}
          </Button>
        </View>
      ) : null}
      {MIA_INBOX ? (
        <Button
          icon="paper-plane-tilt"
          onPress={() => {
            // Mia's chat sends the card once it is open; the message carries only the address.
            $cardForMia.set(mint)
            router.navigate('/chats/mia', { withAnchor: true })
          }}
        >
          {copy.sendToMia}
        </Button>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  field: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 52,
    paddingLeft: space[3],
    paddingRight: space[1],
  },
  flex: { flex: 1 },
  helperCard: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  helperMascot: { height: 64, width: 64 },
  hint: { paddingHorizontal: space[4], paddingTop: space[2] },
  input: { flex: 1, minHeight: 48, paddingVertical: 0 },
  next: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  notice: { gap: space[3] },
  thinking: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  tokens: { gap: space[3] },
  top: { gap: space[3] },
})
