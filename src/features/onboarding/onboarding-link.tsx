import { useEffect, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native'

import { useShieldedScreen } from '@/adapters/screen-shield/screen-shield'
import {
  joinByLink,
  LinkNotFinishedError,
  type LinkOffer,
  newLinkOffer,
  waitForLinkText,
} from '@/features/account/data-access/device-link'
import { LINK_COPY, type LinkCopy } from '@/features/account/link-copy'
import { formatError } from '@/features/wallet/util/format-error'
import { copyIn, toUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { QrCode } from '@/ui/qr-code'
import { InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// A new device joins an account by QR: it shows a code for two minutes, a fresh
// one when that runs out, and waits for the person's phone to scan it in Menu → Devices. The code holds a one-time
// secret, so the screen is kept out of screenshots.

export function linkCopy(language: string): LinkCopy {
  return copyIn(LINK_COPY, toUiLanguage(language))
}

type Phase = { name: 'making' } | { name: 'showing' } | { name: 'joining' } | { name: 'stopped'; line: string }

function lineOf(error: unknown, copy: LinkCopy, stopOf: (error: unknown) => 'offline' | 'later' | 'failed'): string {
  if (error instanceof LinkNotFinishedError) return copy.notFinished
  const stop = stopOf(error)
  return stop === 'offline' ? copy.offline : stop === 'later' ? copy.later : copy.failed
}

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function LinkStep({
  backLabel,
  language,
  onBack,
  onLinked,
  stopOf,
}: {
  backLabel: string
  language: string
  onBack(): void
  onLinked(handle: string): Promise<void>
  stopOf(error: unknown): 'offline' | 'later' | 'failed'
}) {
  useShieldedScreen('recovery-link')
  const copy = linkCopy(language)
  const palette = usePalette()
  const [phase, setPhase] = useState<Phase>({ name: 'making' })
  const [offer, setOffer] = useState<LinkOffer | null>(null)
  const [round, setRound] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let live = true
    ;(async () => {
      const next = await newLinkOffer()
      if (!live) return
      setOffer(next)
      setPhase({ name: 'showing' })
      const found = await waitForLinkText(next, () => live)
      if (!live) return
      // The code ran out unread: a fresh one.
      if (!found) return setRound((n) => n + 1)
      setPhase({ name: 'joining' })
      const joined = await joinByLink(next, found)
      if (live) await onLinked(joined.handle)
    })().catch((error: unknown) => {
      console.warn('[link] this device did not join:', formatError(error))
      if (live) setPhase({ line: lineOf(error, copy, stopOf), name: 'stopped' })
    })
    return () => {
      live = false
    }
    // A new round is what makes a new code; the texts and callbacks follow the screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round])

  useEffect(() => {
    if (phase.name !== 'showing') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [phase.name])

  const working = phase.name === 'joining'
  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} style={styles.fill}>
        <View style={styles.back}>
          <IconButton accessibilityLabel={backLabel} icon="caret-left" onPress={working ? () => undefined : onBack} />
        </View>
        <View style={styles.intro}>
          <View style={styles.titleRow}>
            <Txt accessibilityRole="header" style={styles.fill} variant="title1">
              {copy.linkTitle}
            </Txt>
            <InfoButton body={copy.linkInfo} language={language} title={copy.linkTitle} />
          </View>
          <Txt tone="secondary" variant="subhead">
            {copy.linkLead}
          </Txt>
        </View>
        <Card style={styles.card}>
          {phase.name === 'showing' && offer ? (
            <>
              <View style={styles.qr}>
                <QrCode accessibilityLabel={copy.qrLabel} size={232} value={offer.qr} />
              </View>
              <Txt align="center" tone="tertiary" variant="footnote">
                {copy.validFor(clock(offer.expiresAt - now))}
              </Txt>
            </>
          ) : phase.name === 'stopped' ? (
            <>
              <View style={styles.line}>
                <Icon color={palette.semantic.warning.fg} name="warning-circle" size={18} />
                <Txt color={palette.semantic.warning.fg} style={styles.fill} variant="subhead">
                  {phase.line}
                </Txt>
              </View>
              <Button kind="secondary" onPress={() => setRound((n) => n + 1)} size="small">
                {copy.retry}
              </Button>
            </>
          ) : (
            <View style={styles.waiting}>
              <ActivityIndicator color={palette.text3} />
              {working ? <Txt tone="secondary">{copy.joining}</Txt> : null}
            </View>
          )}
        </Card>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  back: { alignSelf: 'flex-start', marginLeft: -space[2] },
  card: { alignItems: 'stretch', gap: space[3] },
  fill: { flex: 1 },
  intro: { gap: space[1] },
  line: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  qr: { alignItems: 'center', paddingVertical: space[2] },
  scroll: { gap: space[6], paddingBottom: space[4], paddingTop: space[1] },
  titleRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  waiting: { alignItems: 'center', gap: space[3], justifyContent: 'center', minHeight: 232 },
})
