import { useStore } from '@nanostores/react'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Platform, StyleSheet, TextInput, View } from 'react-native'

import { useShieldedFocus } from '@/adapters/screen-shield'
import {
  checkTypedKey,
  recoveryKeyState,
  type RecoveryKeyState,
  type TypedKeyCheck,
} from '@/features/account/data-access/account-recovery'
import { readRecoveryCode } from '@/features/account/data-access/recovery-key'
import { RECOVERY_KEY_COPY } from '@/features/account/recovery-key-copy'
import { normalizeRecoveryCode } from '@/features/account/util/recovery-code'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { bioAvailable, dropBio, enrollBio } from '@/features/lock/data-access/bio-unlock'
import type { AutoLock } from '@/features/lock/data-access/lock-core'
import { requireUnlock } from '@/features/lock/data-access/lock-gate'
import { $lockState, expectTrip, refreshLockState } from '@/features/lock/data-access/lock-session'
import { appLock } from '@/features/lock/data-access/lock-store'
import { usePinTry } from '@/features/lock/data-access/use-pin-try'
import { DURESS_COPY } from '@/features/lock/duress-copy'
import { LOCK_COPY } from '@/features/lock/lock-copy'
import { LockUiPinPad } from '@/features/lock/ui/lock-ui-pin-pad'
import { isPinShape, isTooClose, isTooSimple } from '@/features/lock/util/pin-rules'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Segmented, Toggle } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Card, Screen, SectionTitle } from '@/ui/surface'
import { textStyle, Txt } from '@/ui/text'

// Menu › App lock. Off: what it does and «Turn on». On: when it locks, the fingerprint, a new PIN, the duress
// PIN and turning it off. With the lock on, the screen opens only after an unlock. The duress PIN asks the
// person to type two groups of their recovery key first, then the PIN itself (to keep the two codes apart),
// then the duress PIN twice. Every pad here is kept out of screenshots and recordings.

type Step =
  | { kind: 'home' }
  | { kind: 'create'; line?: string }
  | { kind: 'repeat'; first: string }
  | { kind: 'bioOffer' }
  | { kind: 'change'; line?: string }
  | { kind: 'changeRepeat'; first: string }
  | { kind: 'duress' }
  | { kind: 'duressCheck' }
  | { kind: 'duressPin' }
  | { kind: 'duressEnter'; pin: string; line?: string }
  | { kind: 'duressRepeat'; pin: string; first: string }

const SHIELD_TAG = 'lock-settings'

function pickGroups(count: number): [number, number] {
  const random = globalThis.crypto.getRandomValues(new Uint32Array(2))
  const first = (random[0] % count) + 1
  let second = (random[1] % (count - 1)) + 1
  if (second >= first) second += 1
  return first < second ? [first, second] : [second, first]
}

export function LockFeatureSettings() {
  const copy = useCopy(LOCK_COPY)
  const duressCopy = useCopy(DURESS_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const router = useRouter()
  const params = useLocalSearchParams<{ start?: string }>()
  const lock = useStore($lockState)
  const [opened, setOpened] = useState(!lock.on)
  const [step, setStep] = useState<Step>(() =>
    !lock.on && params.start === 'create' ? { kind: 'create' } : { kind: 'home' },
  )
  const [notice, setNotice] = useState<string | null>(null)
  const [turnOffOpen, setTurnOffOpen] = useState(false)
  const [shake, setShake] = useState(0)
  const [busy, setBusy] = useState(false)
  useShieldedFocus(SHIELD_TAG)

  // With the lock on, the lock's own settings open after an unlock.
  useEffect(() => {
    if (opened) return
    let gone = false
    void requireUnlock('settings').then((unlocked) => {
      if (gone) return
      if (unlocked) setOpened(true)
      else router.back()
    })
    return () => {
      gone = true
    }
  }, [opened, router])

  function refuse(next: Step) {
    setShake((count) => count + 1)
    setStep(next)
  }

  async function finishCreate(pin: string) {
    setBusy(true)
    try {
      await appLock().create(pin)
      refreshLockState()
      setStep(bioAvailable() ? { kind: 'bioOffer' } : { kind: 'home' })
    } catch {
      refuse({ kind: 'create', line: copy.saveFailed })
    }
    setBusy(false)
  }

  async function finishChange(pin: string) {
    setBusy(true)
    try {
      const { duressTurnedOff } = await appLock().changePin(pin)
      refreshLockState()
      setNotice(duressTurnedOff ? copy.pinChangedDuressOff : null)
      setStep({ kind: 'home' })
    } catch {
      refuse({ kind: 'change', line: copy.saveFailed })
    }
    setBusy(false)
  }

  async function finishDuress(duress: string, pin: string) {
    setBusy(true)
    try {
      await appLock().setDuress(duress, pin)
      refreshLockState()
      setNotice(duressCopy.done)
      setStep({ kind: 'duress' })
    } catch {
      refuse({ kind: 'duressEnter', line: copy.saveFailed, pin })
    }
    setBusy(false)
  }

  async function turnBio(on: boolean) {
    setBusy(true)
    try {
      if (on) {
        expectTrip()
        await enrollBio(copy.bioPrompt)
      } else {
        await dropBio()
      }
    } finally {
      refreshLockState()
      setBusy(false)
    }
  }

  async function turnOff() {
    setTurnOffOpen(false)
    setBusy(true)
    try {
      await dropBio()
      await appLock().turnOff()
    } finally {
      refreshLockState()
      setNotice(null)
      setStep({ kind: 'home' })
      setBusy(false)
    }
  }

  function back() {
    if (step.kind === 'home') router.back()
    else if (step.kind.startsWith('duress') && step.kind !== 'duress') setStep({ kind: 'duress' })
    else setStep({ kind: 'home' })
  }

  const header = (
    <View style={styles.header}>
      <IconButton accessibilityLabel={chatsCopy.back} icon="caret-left" onPress={back} />
      <Txt accessibilityRole="header" numberOfLines={1} style={styles.title} variant="title2">
        {step.kind.startsWith('duress') ? duressCopy.row : copy.menuRow}
      </Txt>
      <InfoButton body={copy.info} title={copy.menuRow} />
    </View>
  )

  if (!opened) return <Screen header={header}>{null}</Screen>

  if (step.kind === 'create' || step.kind === 'change') {
    return (
      <Screen header={header} scroll={false}>
        <LockUiPinPad
          busy={busy}
          lead={copy.createLead}
          line={step.line}
          lineTone="danger"
          onComplete={(pin) => {
            if (!isPinShape(pin) || isTooSimple(pin)) {
              refuse({ kind: step.kind, line: copy.tooSimple })
              return
            }
            setStep(step.kind === 'create' ? { first: pin, kind: 'repeat' } : { first: pin, kind: 'changeRepeat' })
          }}
          shake={shake}
          title={copy.createTitle}
        />
      </Screen>
    )
  }

  if (step.kind === 'repeat' || step.kind === 'changeRepeat') {
    return (
      <Screen header={header} scroll={false}>
        <LockUiPinPad
          busy={busy}
          onComplete={(pin) => {
            const again: Step =
              step.kind === 'repeat' ? { kind: 'create', line: copy.mismatch } : { kind: 'change', line: copy.mismatch }
            if (pin !== step.first) {
              refuse(again)
              return
            }
            void (step.kind === 'repeat' ? finishCreate(pin) : finishChange(pin))
          }}
          shake={shake}
          title={copy.repeatTitle}
        />
      </Screen>
    )
  }

  if (step.kind === 'bioOffer') {
    return (
      <Screen header={header}>
        <Card style={styles.block}>
          <View style={styles.titleRow}>
            <Icon name="fingerprint" size={28} />
            <Txt style={styles.fill} variant="title3">
              {copy.bioOfferTitle}
            </Txt>
            <InfoButton body={duressCopy.bioRisk} title={copy.fingerprint} />
          </View>
          <Txt tone="secondary">{copy.bioOfferLead}</Txt>
          <Button
            icon="fingerprint"
            loading={busy}
            onPress={() => void turnBio(true).then(() => setStep({ kind: 'home' }))}
          >
            {copy.useBio}
          </Button>
          <Button kind="ghost" onPress={() => setStep({ kind: 'home' })}>
            {copy.pinOnly}
          </Button>
        </Card>
      </Screen>
    )
  }

  if (step.kind === 'duressCheck') {
    return (
      <Screen header={header}>
        <DuressKeyCheck onChecked={() => setStep({ kind: 'duressPin' })} />
      </Screen>
    )
  }

  if (step.kind === 'duressPin') {
    return (
      <Screen header={header} scroll={false}>
        <DuressPinCheck onPin={(pin) => setStep({ kind: 'duressEnter', pin })} />
      </Screen>
    )
  }

  if (step.kind === 'duressEnter') {
    return (
      <Screen header={header} scroll={false}>
        <LockUiPinPad
          busy={busy}
          line={step.line}
          lineTone="danger"
          onComplete={(duress) => {
            if (isTooClose(duress, step.pin)) refuse({ kind: 'duressEnter', line: duressCopy.tooClose, pin: step.pin })
            else if (!isPinShape(duress) || isTooSimple(duress))
              refuse({ kind: 'duressEnter', line: copy.tooSimple, pin: step.pin })
            else setStep({ first: duress, kind: 'duressRepeat', pin: step.pin })
          }}
          shake={shake}
          title={duressCopy.enterTitle}
        />
      </Screen>
    )
  }

  if (step.kind === 'duressRepeat') {
    return (
      <Screen header={header} scroll={false}>
        <LockUiPinPad
          busy={busy}
          onComplete={(duress) => {
            if (duress !== step.first) refuse({ kind: 'duressEnter', line: copy.mismatch, pin: step.pin })
            else void finishDuress(duress, step.pin)
          }}
          shake={shake}
          title={duressCopy.repeatTitle}
        />
      </Screen>
    )
  }

  if (step.kind === 'duress') {
    return (
      <Screen header={header}>
        <DuressIntro
          busy={busy}
          notice={notice}
          onCreate={() => {
            setNotice(null)
            setStep(lock.keyChecked ? { kind: 'duressPin' } : { kind: 'duressCheck' })
          }}
          onRemove={() => {
            setBusy(true)
            void appLock()
              .removeDuress()
              .finally(() => {
                refreshLockState()
                setNotice(null)
                setBusy(false)
              })
          }}
        />
      </Screen>
    )
  }

  if (!lock.on) {
    return (
      <Screen header={header}>
        <Card style={styles.block}>
          <View style={styles.titleRow}>
            <Icon name="lock" size={28} />
            <Txt style={styles.fill} variant="title3">
              {copy.offerTitle}
            </Txt>
          </View>
          <Txt tone="secondary">{copy.offerLead}</Txt>
          <Button icon="lock" onPress={() => setStep({ kind: 'create' })}>
            {copy.turnOn}
          </Button>
        </Card>
      </Screen>
    )
  }

  const canBio = lock.bio || bioAvailable()
  return (
    <Screen header={header}>
      {notice ? (
        <Card style={styles.block}>
          <Txt accessibilityLiveRegion="polite" tone="secondary">
            {notice}
          </Txt>
        </Card>
      ) : null}
      <SectionTitle>{copy.autoLockTitle}</SectionTitle>
      <Segmented<AutoLock>
        items={[
          { id: 'now', label: copy.autoLockNow },
          { id: '1m', label: copy.autoLock1 },
          { id: '15m', label: copy.autoLock15 },
        ]}
        onSelect={(value) => {
          appLock().setAutoLock(value)
          refreshLockState()
        }}
        selected={lock.autoLock}
      />
      <Card padded={false} style={styles.links}>
        {canBio ? (
          <Row
            leading={<RowIcon name="fingerprint" />}
            title={copy.fingerprint}
            titleLines={2}
            titleAccessory={<InfoButton body={duressCopy.bioRisk} title={copy.fingerprint} />}
            trailing={
              <Toggle
                accessibilityLabel={copy.fingerprint}
                disabled={busy}
                onChange={(on) => void turnBio(on)}
                value={lock.bio}
              />
            }
          />
        ) : null}
        <Row
          chevron
          leading={<RowIcon name="key" />}
          onPress={() => {
            setNotice(null)
            setStep({ kind: 'change' })
          }}
          title={copy.changePin}
          titleLines={2}
        />
        <Row
          chevron
          leading={<RowIcon name="shield-check" />}
          onPress={() => {
            setNotice(null)
            setStep({ kind: 'duress' })
          }}
          subtitle={lock.duress ? duressCopy.stateOn : duressCopy.stateOff}
          subtitleLines={0}
          title={duressCopy.row}
          titleLines={2}
        />
      </Card>
      <Button kind="danger" loading={busy} onPress={() => setTurnOffOpen(true)}>
        {copy.turnOff}
      </Button>
      <Sheet onClose={() => setTurnOffOpen(false)} open={turnOffOpen} title={copy.turnOff}>
        <Txt tone="secondary">{copy.turnOffLead}</Txt>
        <Button kind="danger" onPress={() => void turnOff()}>
          {copy.turnOff}
        </Button>
        <Button kind="ghost" onPress={() => setTurnOffOpen(false)}>
          {copy.cancel}
        </Button>
      </Sheet>
    </Screen>
  )
}

function RowIcon({ name }: { name: 'fingerprint' | 'key' | 'shield-check' }) {
  const palette = usePalette()
  return (
    <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
      <Icon color={palette.accentText} name={name} size={20} />
    </View>
  )
}

/** The duress PIN's first screen: what it wipes and what stays, then «Set» or «Turn off». */
function DuressIntro({
  busy,
  notice,
  onCreate,
  onRemove,
}: {
  busy: boolean
  notice: string | null
  onCreate: () => void
  onRemove: () => void
}) {
  const copy = useCopy(DURESS_COPY)
  const lock = useStore($lockState)
  return (
    <>
      {notice ? (
        <Card style={styles.block}>
          <Txt accessibilityLiveRegion="polite" tone="secondary">
            {notice}
          </Txt>
        </Card>
      ) : null}
      <Txt tone="secondary">{copy.lead}</Txt>
      <Card style={styles.block}>
        <View style={styles.titleRow}>
          <Txt style={styles.fill} variant="bodyStrong">
            {copy.goesTitle}
          </Txt>
          <InfoButton body={copy.walletInfo} title={copy.goesTitle} />
        </View>
        <Txt tone="secondary">{copy.goes}</Txt>
        <Txt variant="bodyStrong">{copy.staysTitle}</Txt>
        <Txt tone="secondary">{copy.stays}</Txt>
        <Txt tone="secondary">{copy.noReturn}</Txt>
        <Txt tone="secondary">{copy.looks}</Txt>
      </Card>
      {lock.bio ? (
        <View style={styles.titleRow}>
          <Txt style={styles.fill} tone="secondary" variant="subhead">
            {copy.bioNote}
          </Txt>
          <InfoButton body={copy.bioRisk} title={copy.row} />
        </View>
      ) : null}
      {lock.duress ? (
        <Button kind="secondary" loading={busy} onPress={onRemove}>
          {copy.remove}
        </Button>
      ) : (
        <Button icon="shield-check" loading={busy} onPress={onCreate}>
          {copy.create}
        </Button>
      )}
    </>
  )
}

/**
 * Before the duress PIN can wipe, the person shows they hold the recovery key: the whole key of 1.3.0, checked
 * against the account's key on the phone (the key itself is not on the phone), or two groups of the code of
 * 1.1.1–1.2.0, which is.
 */
function DuressKeyCheck({ onChecked }: { onChecked: () => void }) {
  const [state, setState] = useState<RecoveryKeyState | null>(null)
  useEffect(() => {
    let gone = false
    void recoveryKeyState()
      .catch(() => 'none' as const)
      .then((value) => !gone && setState(value))
    return () => {
      gone = true
    }
  }, [])
  if (state === null) return null
  return state === 'set' ? <DuressWholeKeyCheck onChecked={onChecked} /> : <DuressGroupsCheck onChecked={onChecked} />
}

/** The whole recovery key of 1.3.0, typed and checked on the phone. */
function DuressWholeKeyCheck({ onChecked }: { onChecked: () => void }) {
  const copy = useCopy(DURESS_COPY)
  const keyCopy = useCopy(RECOVERY_KEY_COPY)
  const palette = usePalette()
  const [code, setCode] = useState('')
  const [result, setResult] = useState<TypedKeyCheck | null>(null)
  const [working, setWorking] = useState(false)

  async function check() {
    setWorking(true)
    try {
      const answer = await checkTypedKey(code)
      if (answer !== 'match') {
        setResult(answer)
        return
      }
      await appLock().markKeyChecked()
      refreshLockState()
      onChecked()
    } finally {
      setWorking(false)
    }
  }

  const lines: Record<Exclude<TypedKeyCheck, 'match'>, string> = {
    bad: keyCopy.checkBad,
    old_code: keyCopy.checkOld,
    other: keyCopy.checkOther,
  }
  return (
    <Card style={styles.block}>
      <Txt variant="title3">{copy.checkTitle}</Txt>
      <Txt tone="secondary">{keyCopy.checkKeyLead}</Txt>
      <TextInput
        accessibilityHint={keyCopy.codeHint}
        accessibilityLabel={keyCopy.codeLabel}
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        editable={!working}
        importantForAutofill="no"
        keyboardType={Platform.OS === 'ios' ? 'ascii-capable' : 'visible-password'}
        maxLength={60}
        multiline
        onChangeText={(text) => {
          setResult(null)
          setCode(text)
        }}
        placeholder="XXXX XXXX XXXX XXXX"
        placeholderTextColor={palette.text3}
        selectionColor={palette.accent}
        spellCheck={false}
        style={[
          styles.field,
          textStyle('body', 600),
          {
            backgroundColor: palette.sunken,
            borderColor: result && result !== 'match' ? palette.danger : palette.border,
            color: palette.text,
          },
        ]}
        value={code}
      />
      <Txt tone="tertiary" variant="footnote">
        {keyCopy.codeHint}
      </Txt>
      {result && result !== 'match' ? (
        <Txt accessibilityLiveRegion="assertive" color={palette.danger} variant="subhead">
          {lines[result]}
        </Txt>
      ) : null}
      <Button disabled={working || code.trim().length === 0} loading={working} onPress={() => void check()}>
        {copy.check}
      </Button>
    </Card>
  )
}

/** Two random groups of the person's own copy of the code of 1.1.1–1.2.0, before the duress PIN can wipe. */
function DuressGroupsCheck({ onChecked }: { onChecked: () => void }) {
  const copy = useCopy(DURESS_COPY)
  const palette = usePalette()
  const router = useRouter()
  const [groups, setGroups] = useState<{ code: string[]; asked: [number, number] } | null | 'none'>(null)
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const [wrong, setWrong] = useState(false)

  useEffect(() => {
    let gone = false
    void readRecoveryCode()
      .catch(() => null)
      .then((code) => {
        if (gone) return
        if (!code) {
          setGroups('none')
          return
        }
        const split = code.split(' ')
        setGroups({ asked: pickGroups(split.length), code: split })
      })
    return () => {
      gone = true
    }
  }, [])

  if (groups === null) return null
  if (groups === 'none') {
    return (
      <Card style={styles.block}>
        <Txt tone="secondary">{copy.needKey}</Txt>
        <Button icon="key" kind="secondary" onPress={() => router.push('/settings/recovery-key')}>
          {copy.showKey}
        </Button>
      </Card>
    )
  }

  const [a, b] = groups.asked
  function check() {
    if (groups === null || groups === 'none') return
    const okA = normalizeRecoveryCode(first) === groups.code[a - 1]
    const okB = normalizeRecoveryCode(second) === groups.code[b - 1]
    if (!okA || !okB) {
      setWrong(true)
      return
    }
    void appLock()
      .markKeyChecked()
      .then(() => {
        refreshLockState()
        onChecked()
      })
  }

  const field = [
    styles.field,
    textStyle('title3', 600),
    { backgroundColor: palette.sunken, borderColor: wrong ? palette.danger : palette.border, color: palette.text },
  ]
  return (
    <Card style={styles.block}>
      <Txt variant="title3">{copy.checkTitle}</Txt>
      <Txt tone="secondary">{copy.checkLead(a, b)}</Txt>
      <View style={styles.fields}>
        {[
          { n: a, set: setFirst, value: first },
          { n: b, set: setSecond, value: second },
        ].map((item) => (
          <View key={item.n} style={styles.fieldBox}>
            <Txt tone="secondary" variant="footnote">
              {copy.groupLabel(item.n)}
            </Txt>
            <TextInput
              accessibilityLabel={copy.groupLabel(item.n)}
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect={false}
              importantForAutofill="no"
              keyboardType={Platform.OS === 'ios' ? 'ascii-capable' : 'visible-password'}
              maxLength={4}
              onChangeText={(text) => {
                setWrong(false)
                item.set(text)
              }}
              selectionColor={palette.accent}
              spellCheck={false}
              style={field}
              value={item.value}
            />
          </View>
        ))}
      </View>
      {wrong ? (
        <Txt accessibilityLiveRegion="assertive" color={palette.danger} variant="subhead">
          {copy.checkWrong}
        </Txt>
      ) : null}
      <Button disabled={first.length < 4 || second.length < 4} onPress={check}>
        {copy.check}
      </Button>
    </Card>
  )
}

/** The PIN itself, before a duress PIN is chosen: the two are kept apart. The same pad and rules as the lock. */
function DuressPinCheck({ onPin }: { onPin: (pin: string) => void }) {
  const copy = useCopy(LOCK_COPY)
  const pinTry = usePinTry(onPin)
  return (
    <LockUiPinPad
      busy={pinTry.busy}
      line={pinTry.line}
      lineTone="danger"
      onComplete={(pin) => void pinTry.submit(pin)}
      shake={pinTry.shake}
      title={copy.unlockTitle}
    />
  )
}

const styles = StyleSheet.create({
  block: { gap: space[3] },
  field: {
    borderRadius: radius.sm,
    borderWidth: 1,
    letterSpacing: 2,
    minHeight: 52,
    paddingHorizontal: space[3],
    textAlign: 'center',
  },
  fieldBox: { flex: 1, gap: space[1] },
  fields: { flexDirection: 'row', gap: space[3] },
  fill: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  links: { overflow: 'hidden' },
  rowIcon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  title: { flex: 1 },
  titleRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
})
