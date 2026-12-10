import { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'

import type { AccountProfile } from '@/features/account/util/profile'
import { saveMyName } from '@/features/chats/data-access/chat-directory'
import { cleanName, nameToShare, passesForUs } from '@/features/chats/util/display-name'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton, Sheet } from '@/ui/sheet'
import { textStyle, Txt } from '@/ui/text'

// "Name for friends" (T-216, C-135): the name the person's friends see in chats. It changes here and
// goes at once to every chat they accepted. One field and one button; why no server sees the name
// waits under (i). An empty field takes the name away, and friends see the @name again.

export function SettingsUiFriendsName({
  onClose,
  open,
  profile,
}: {
  onClose: () => void
  open: boolean
  profile: AccountProfile
}) {
  const copy = useCopy(SETTINGS_COPY).friendsName
  const palette = usePalette()
  const current = nameToShare(profile) ?? ''
  const [value, setValue] = useState(current)
  const [saving, setSaving] = useState(false)
  // Each opening starts from the name as it is now.
  const [openedWith, setOpenedWith] = useState(open)
  if (open !== openedWith) {
    setOpenedWith(open)
    if (open) setValue(current)
  }
  const clean = cleanName(value)
  // A name that passes for LUNKO or Mia would never reach friends: say so before it is saved.
  const ours = clean !== '' && passesForUs(clean)
  const locked = ours || clean === current

  async function save() {
    if (locked || saving) return
    setSaving(true)
    try {
      await saveMyName(clean)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet onClose={onClose} open={open}>
      <View style={styles.header}>
        <Txt accessibilityRole="header" style={styles.flex} variant="title3">
          {copy.title}
        </Txt>
        <InfoButton body={copy.info} title={copy.title} />
      </View>
      <View style={[styles.field, { backgroundColor: palette.sunken }]}>
        <TextInput
          accessibilityLabel={copy.title}
          autoCapitalize="words"
          autoFocus
          maxLength={40}
          onChangeText={setValue}
          onSubmitEditing={() => void save()}
          placeholder={`@${profile.handle}`}
          placeholderTextColor={palette.text3}
          returnKeyType="done"
          selectionColor={palette.accent}
          style={[styles.input, textStyle('title3', 600), { color: palette.text }]}
          value={value}
        />
      </View>
      {ours ? (
        <Txt color={palette.mood.caution.text} variant="footnote">
          {copy.ours}
        </Txt>
      ) : null}
      <Button disabled={locked} loading={saving} onPress={() => void save()}>
        {copy.save}
      </Button>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  field: { borderRadius: radius.card, paddingHorizontal: space[4], paddingVertical: space[2] },
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  input: { paddingVertical: space[2] },
})
