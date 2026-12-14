import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'

import { useAccount } from '@/features/account/data-access/account-store'
import { EdgeError, EdgeUnreachableError, findName } from '@/features/account/data-access/edge-account'
import { knownHandleProblem, normalizeHandle } from '@/features/account/util/handle'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { refreshChats, rememberFound } from '@/features/chats/data-access/chat-directory'
import { FIND_COPY } from '@/features/chats/find-copy'
import { FOUND_CODE, helloLink } from '@/features/chats/util/invite'
import { openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { ONBOARDING_COPY } from '@/features/onboarding/onboarding-copy'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { textStyle, Txt } from '@/ui/text'

// «New chat»: a chat by exact @name. No suggestions, no directory and no prefix: the phone checks the
// name's form with the sign-in's rules and words, Edge answers with the inbox of a person who turned on
// «Findable by handle» or with nobody, one answer for every reason. The person found is a row with the
// @name alone: no picture, no display name, no badge. «Write» says hello with a code no invite has, so
// the chat lands in their Requests and they decide.

type Found = { handle: string; inboxId: string }

type Step =
  | { kind: 'idle' }
  | { kind: 'finding' }
  | { kind: 'found'; found: Found }
  | { kind: 'writing'; found: Found }
  | { kind: 'line'; text: string; icon: IconName }

export function ChatsFeatureNew() {
  const copy = useCopy(FIND_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const onboarding = useCopy(ONBOARDING_COPY)
  const router = useRouter()
  const palette = usePalette()
  const account = useAccount()
  const me = account.status === 'ready' ? account.profile.handle : null
  const [input, setInput] = useState('')
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const handle = normalizeHandle(input)
  const problem = input.length === 0 ? null : knownHandleProblem(handle)
  const finding = step.kind === 'finding'
  const canFind = me !== null && input.length > 0 && problem === null && !finding && step.kind !== 'writing'

  function edit(text: string) {
    setInput(text)
    if (step.kind !== 'finding' && step.kind !== 'writing') setStep({ kind: 'idle' })
  }

  async function onFind() {
    if (!canFind) return
    if (handle === me) return setStep({ icon: 'warning-circle', kind: 'line', text: copy.self })
    setStep({ kind: 'finding' })
    try {
      const result = await findName(handle)
      switch (result.status) {
        case 'found':
          return setStep({ found: { handle: result.handle, inboxId: result.inboxId }, kind: 'found' })
        case 'not_found':
          return setStep({ icon: 'warning-circle', kind: 'line', text: copy.notFound(result.handle) })
        case 'limited':
          return setStep({ icon: 'warning-circle', kind: 'line', text: copy.limited })
        case 'network_limited':
          return setStep({ icon: 'warning-circle', kind: 'line', text: copy.networkLimited })
      }
    } catch (error) {
      // The technical reason goes to the device log only.
      console.warn('[find] not searched:', formatError(error))
      if (error instanceof EdgeUnreachableError)
        return setStep({ icon: 'warning-circle', kind: 'line', text: copy.offline })
      if (error instanceof EdgeError && error.code === 'no_name') {
        return setStep({ icon: 'warning-circle', kind: 'line', text: copy.needName })
      }
      setStep({ icon: 'warning-circle', kind: 'line', text: copy.failed })
    }
  }

  async function onWrite(found: Found) {
    if (!me) return
    setStep({ found, kind: 'writing' })
    try {
      const session = await openSharedMessaging()
      if (found.inboxId === session.inboxId) return setStep({ icon: 'warning-circle', kind: 'line', text: copy.self })
      await rememberFound(found.inboxId, found.handle)
      // A chat with this person already: «Write» opens it as it is.
      const started = (await session.history(found.inboxId, 1)).length > 0
      if (!started) await session.sendText(found.inboxId, helloLink({ code: FOUND_CODE, handle: me }))
      void refreshChats()
      router.replace({ params: { inbox: found.inboxId }, pathname: '/chats/person' })
    } catch (error) {
      console.warn('[find] chat not opened:', formatError(error))
      setStep({ icon: 'warning-circle', kind: 'line', text: chatsCopy.checkConnection })
    }
  }

  const found = step.kind === 'found' || step.kind === 'writing' ? step.found : null
  const line =
    me === null
      ? { icon: 'user-circle' as IconName, text: copy.needName }
      : problem
        ? { icon: 'warning-circle' as IconName, text: onboarding.problems[problem] }
        : step.kind === 'line'
          ? step
          : null

  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={chatsCopy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" numberOfLines={1} style={styles.fill} variant="title2">
            {copy.newChat}
          </Txt>
        </View>
      }
    >
      <Card style={styles.card}>
        <View style={styles.fieldRow}>
          <View style={[styles.field, { backgroundColor: palette.sunken, borderColor: palette.border }, styles.fill]}>
            <Txt tone="tertiary">@</Txt>
            <TextInput
              accessibilityLabel={copy.field}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect={false}
              autoFocus={me !== null}
              editable={me !== null && !finding && step.kind !== 'writing'}
              importantForAutofill="no"
              keyboardType="visible-password"
              maxLength={32}
              onChangeText={edit}
              onSubmitEditing={() => void onFind()}
              placeholder={copy.field.replace(/^@/, '')}
              placeholderTextColor={palette.text3}
              returnKeyType="search"
              selectionColor={palette.accent}
              spellCheck={false}
              style={[styles.input, textStyle('body', 500), { color: palette.text }]}
              value={input}
            />
          </View>
          <InfoButton body={copy.fieldInfo} title={copy.newChat} />
        </View>
        {line ? (
          <View accessibilityLiveRegion="polite" style={styles.line}>
            <Icon color={palette.semantic.warning.fg} name={line.icon} size={18} />
            <Txt color={palette.semantic.warning.fg} style={styles.fill} variant="subhead">
              {line.text}
            </Txt>
          </View>
        ) : null}
        {found ? null : (
          <Button disabled={!canFind} icon="magnifying-glass" loading={finding} onPress={() => void onFind()}>
            {copy.find}
          </Button>
        )}
      </Card>

      {found ? (
        <Card style={styles.card}>
          {/* The @name alone: what the search answered, and nothing it did not. */}
          <Txt numberOfLines={1} variant="title3">{`@${found.handle}`}</Txt>
          <Txt tone="secondary" variant="subhead">
            {copy.foundNote}
          </Txt>
          <Button icon="paper-plane-tilt" loading={step.kind === 'writing'} onPress={() => void onWrite(found)}>
            {copy.write}
          </Button>
        </Card>
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  card: { gap: space[3] },
  field: {
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    paddingLeft: space[3],
  },
  fieldRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  fill: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  input: { flex: 1, paddingLeft: space[1], paddingRight: space[3], paddingVertical: space[3] },
  line: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
})
