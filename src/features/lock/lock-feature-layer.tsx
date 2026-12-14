import { useStore } from '@nanostores/react'
import { useEffect, useEffectEvent, useState } from 'react'
import { BackHandler, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useShieldedScreen } from '@/adapters/screen-shield'
import { useAccount } from '@/features/account/data-access/account-store'
import { enrollBio, unlockWithBio } from '@/features/lock/data-access/bio-unlock'
import {
  $lockLayer,
  type LockLayer,
  settleCancelled,
  settleUnlocked,
  type UnlockPurpose,
} from '@/features/lock/data-access/lock-gate'
import { $lockCover, $lockState, expectTrip, refreshLockState } from '@/features/lock/data-access/lock-session'
import { usePinTry, useWipePhone } from '@/features/lock/data-access/use-pin-try'
import { LOCK_COPY, type LockCopy } from '@/features/lock/lock-copy'
import { LockUiHoldButton } from '@/features/lock/ui/lock-ui-hold-button'
import { LockUiPinPad } from '@/features/lock/ui/lock-ui-pin-pad'
import { useCopy } from '@/i18n/language'
import { Button, LinkText } from '@/ui/button'
import { space, usePalette } from '@/ui/look'
import { LunkoMark } from '@/ui/mark'
import { Sheet } from '@/ui/sheet'
import { VeilLight } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The lock layer above every screen. Before the unlock nothing of the app shows: only the mark on the theme's
// background. With the fingerprint on, the system window opens by itself and «Use PIN» stays beneath it. The
// pad is kept out of screenshots and recordings. «Forgot your PIN?» offers the one way back: wipe and start
// over, after a hold.

function padTitle(purpose: UnlockPurpose, copy: LockCopy): string {
  if (purpose === 'money') return copy.unlockMoney
  if (purpose === 'sign') return copy.unlockSign
  if (purpose === 'key') return copy.unlockKey
  return copy.unlockTitle
}

function bioPrompt(purpose: UnlockPurpose, copy: LockCopy): string {
  if (purpose === 'money') return copy.bioPromptMoney
  if (purpose === 'sign') return copy.bioPromptSign
  if (purpose === 'key') return copy.bioPromptKey
  return copy.bioPrompt
}

export function LockFeatureLayer() {
  const layer = useStore($lockLayer)
  const cover = useStore($lockCover)
  const account = useAccount()
  if (account.status !== 'ready') return null
  if (layer) return <LockPanel key={layer.purpose} layer={layer} />
  if (cover) return <LockCover />
  return null
}

/** The theme's background and the mark: what shows while the app is away or being wiped. */
function LockCover() {
  const palette = usePalette()
  return (
    <View
      accessibilityViewIsModal
      importantForAccessibility="yes"
      style={[StyleSheet.absoluteFill, styles.cover, { backgroundColor: palette.canvas }]}
    >
      <VeilLight />
      <LunkoMark size={56} />
    </View>
  )
}

function LockPanel({ layer }: { layer: LockLayer }) {
  const copy = useCopy(LOCK_COPY)
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const state = useStore($lockState)
  const wipe = useWipePhone()
  const [startWithBio] = useState(state.bio)
  const [mode, setMode] = useState<'bio' | 'pin'>(startWithBio ? 'bio' : 'pin')
  const [bioLine, setBioLine] = useState<string | null>(null)
  const [renewBio, setRenewBio] = useState(false)
  const [forgotOpen, setForgotOpen] = useState(false)
  const [forgotWiping, setForgotWiping] = useState(false)
  useShieldedScreen('lock-pad')

  const pinTry = usePinTry(() => {
    // Fingerprints changed: after the PIN, a second system window writes a new token behind the finger.
    if (renewBio) {
      expectTrip()
      void enrollBio(copy.bioPrompt).finally(() => {
        refreshLockState()
        settleUnlocked()
      })
      return
    }
    settleUnlocked()
  })

  async function runBio() {
    expectTrip()
    const result = await unlockWithBio(bioPrompt(layer.purpose, copy))
    if (result === 'ok') {
      settleUnlocked()
      return
    }
    setMode('pin')
    if (result === 'changed') {
      setBioLine(copy.bioChanged)
      setRenewBio(true)
    } else if (result === 'unavailable') {
      setBioLine(copy.bioUnavailable)
    }
  }

  // The system fingerprint window opens by itself, once per layer.
  const openBioOnce = useEffectEvent(() => void runBio())
  useEffect(() => {
    if (!startWithBio) return
    const timer = setTimeout(openBioOnce, 0)
    return () => clearTimeout(timer)
  }, [startWithBio])

  // The system back closes an ask that can be cancelled; the entry lock stays.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (layer.cancellable) settleCancelled()
      return true
    })
    return () => subscription.remove()
  }, [layer.cancellable])

  if (pinTry.wiping || forgotWiping) return <LockCover />

  const line = pinTry.line ?? bioLine
  const footer = (
    <>
      <LinkText onPress={() => setForgotOpen(true)}>{copy.forgotPin}</LinkText>
      {layer.cancellable ? (
        <Button kind="ghost" onPress={settleCancelled} size="small">
          {copy.cancel}
        </Button>
      ) : null}
    </>
  )

  return (
    <View
      accessibilityViewIsModal
      style={[
        StyleSheet.absoluteFill,
        styles.panel,
        { backgroundColor: palette.canvas, paddingBottom: insets.bottom + space[4], paddingTop: insets.top + space[6] },
      ]}
    >
      <VeilLight />
      <LunkoMark size={40} />
      {mode === 'bio' ? (
        <View style={styles.bioWait}>
          <Txt accessibilityRole="header" align="center" variant="title2">
            {padTitle(layer.purpose, copy)}
          </Txt>
          <Button kind="secondary" onPress={() => setMode('pin')}>
            {copy.usePin}
          </Button>
        </View>
      ) : (
        <LockUiPinPad
          busy={pinTry.busy}
          extraKey={
            state.bio && !renewBio
              ? { icon: 'fingerprint', label: copy.useBio, onPress: () => void runBio() }
              : undefined
          }
          footer={footer}
          line={line}
          lineTone={pinTry.line ? 'danger' : 'secondary'}
          onComplete={(pin) => void pinTry.submit(pin)}
          shake={pinTry.shake}
          title={padTitle(layer.purpose, copy)}
        />
      )}
      <Sheet onClose={() => setForgotOpen(false)} open={forgotOpen} overLock title={copy.forgotPin}>
        <Txt tone="secondary">{copy.info}</Txt>
        <Txt tone="secondary">{copy.forgotWipe}</Txt>
        <LockUiHoldButton
          hint={copy.wipeHold}
          label={copy.wipeRestart}
          onDone={() => {
            setForgotOpen(false)
            setForgotWiping(true)
            void wipe()
          }}
        />
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  bioWait: { alignItems: 'center', flex: 1, gap: space[6], justifyContent: 'center', paddingHorizontal: space[6] },
  cover: { alignItems: 'center', justifyContent: 'center', zIndex: 1000 },
  panel: { alignItems: 'center', gap: space[6], justifyContent: 'space-between', zIndex: 1000 },
})
