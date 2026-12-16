import { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'

import { checkTypedKey, type TypedKeyCheck, typedAccountKey } from '@/features/account/data-access/account-recovery'
import { RECOVERY_KEY_COPY } from '@/features/account/recovery-key-copy'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Card } from '@/ui/surface'
import { textStyle, Txt } from '@/ui/text'

// The recovery key typed by hand, checked against the account's key on the phone before anything uses it: for
// «Check», «Replace», «Keep behind fingerprint» in Menu › Recovery key and for revoking a device.

/** A typed code, checked against the account's key on the phone. */
export function AccountUiEnterKey({
  lead,
  onCancel,
  onKey,
  purpose,
}: {
  /** The line above the field, in place of the purpose's own. */
  lead?: string
  onCancel(): void
  onKey(key: Uint8Array): void
  purpose: 'check' | 'replace' | 'save' | 'revoke'
}) {
  const keyCopy = useCopy(RECOVERY_KEY_COPY)
  const palette = usePalette()
  const [code, setCode] = useState('')
  const [result, setResult] = useState<TypedKeyCheck | null>(null)
  const [working, setWorking] = useState(false)

  async function onSubmit() {
    setWorking(true)
    try {
      if (purpose === 'check') {
        setResult(await checkTypedKey(code))
        return
      }
      const typed = await typedAccountKey(code)
      if ('key' in typed) onKey(typed.key)
      else setResult(typed.problem)
    } finally {
      setWorking(false)
    }
  }

  const lines: Record<TypedKeyCheck, string> = {
    bad: keyCopy.checkBad,
    match: keyCopy.checkMatch,
    old_code: keyCopy.checkOld,
    other: keyCopy.checkOther,
  }
  return (
    <>
      <Txt tone="secondary" variant="subhead">
        {lead ?? (purpose === 'replace' ? keyCopy.replaceLead : keyCopy.checkKeyLead)}
      </Txt>
      <Card style={styles.enter}>
        <Txt variant="bodyStrong">{purpose === 'replace' ? keyCopy.enterCurrent : keyCopy.codeLabel}</Txt>
        <TextInput
          accessibilityHint={keyCopy.codeHint}
          accessibilityLabel={keyCopy.codeLabel}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect={false}
          autoFocus
          editable={!working}
          importantForAutofill="no"
          maxLength={60}
          multiline
          onChangeText={(text) => {
            setCode(text)
            setResult(null)
          }}
          placeholder="XXXX XXXX XXXX XXXX"
          placeholderTextColor={palette.text3}
          selectionColor={palette.accent}
          spellCheck={false}
          style={[
            styles.code,
            textStyle('body', 600),
            { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text },
          ]}
          value={code}
        />
        <Txt tone="tertiary" variant="footnote">
          {keyCopy.codeHint}
        </Txt>
      </Card>
      {result ? (
        <AccountUiStatusLine
          color={result === 'match' ? palette.semantic.success.fg : palette.semantic.warning.fg}
          icon={result === 'match' ? 'check-circle' : 'warning-circle'}
        >
          {lines[result]}
        </AccountUiStatusLine>
      ) : null}
      <Button disabled={working || code.trim().length === 0} loading={working} onPress={() => void onSubmit()}>
        {purpose === 'check' ? keyCopy.check : keyCopy.continue}
      </Button>
      <Button kind="secondary" onPress={onCancel}>
        {result === 'match' ? keyCopy.done : keyCopy.notNow}
      </Button>
    </>
  )
}

/** A status with its meaning in words; the colour and the icon only repeat it. */
export function AccountUiStatusLine({ children, color, icon }: { children: string; color: string; icon: IconName }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.line}>
      <Icon color={color} name={icon} size={18} />
      <Txt color={color} style={styles.title} variant="subhead">
        {children}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  code: {
    borderRadius: radius.md,
    borderWidth: 1,
    letterSpacing: 1,
    minHeight: 88,
    paddingHorizontal: space[3],
    paddingVertical: space[3],
    textAlignVertical: 'top',
  },
  enter: { gap: space[3] },
  line: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  title: { flex: 1 },
})
