import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import {
  $blocked,
  $contacts,
  MIA_CHATS,
  refreshBlocked,
  unblockPerson,
} from '@/features/chats/data-access/chat-directory'
import { peerView } from '@/features/chats/util/display-name'
import { SAFETY_COPY } from '@/features/safety/safety-copy'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { space } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The people blocked on this account (SOCIAL «Блок»), with their confirmed @names. Unblocking brings
// their chat back among the chats.

export function SafetyFeatureBlocked() {
  const copy = useCopy(SAFETY_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const router = useRouter()
  const blocked = useStore($blocked)
  const contacts = useStore($contacts)
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    void refreshBlocked()
  }, [])

  const unblock = async (inboxId: string) => {
    setBusy(inboxId)
    setFailed(false)
    try {
      await unblockPerson(inboxId)
    } catch (error) {
      console.warn('[blocked] not unblocked:', formatError(error))
      setFailed(true)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" style={styles.title} variant="title2">
            {copy.blocked}
          </Txt>
        </View>
      }
      onRefresh={() => void refreshBlocked()}
    >
      {blocked.status === 'failed' ? (
        <Card style={styles.notice}>
          <Txt tone="secondary">{copy.blockedFailed}</Txt>
          <Button kind="secondary" onPress={() => void refreshBlocked()}>
            {chatsCopy.tryAgain}
          </Button>
        </Card>
      ) : blocked.status === 'ready' && blocked.people.length === 0 ? (
        <Card style={styles.notice}>
          <Txt tone="secondary">{copy.blockedEmpty}</Txt>
        </Card>
      ) : blocked.status === 'ready' ? (
        <Card padded={false} style={styles.list}>
          {blocked.people.map((inboxId) => {
            // A blocked person keeps the name their chat showed (T-216).
            const view = peerView(inboxId, contacts[inboxId], chatsCopy.newContact, MIA_CHATS)
            return (
              <Row
                key={inboxId}
                leading={<Avatar label={initials(view.avatar)} seed={view.seed} size={40} />}
                title={view.title}
                trailing={
                  <Button
                    kind="secondary"
                    loading={busy === inboxId}
                    onPress={() => void unblock(inboxId)}
                    size="small"
                  >
                    {copy.unblock}
                  </Button>
                }
              />
            )
          })}
        </Card>
      ) : null}
      {failed ? (
        <Txt align="center" tone="secondary" variant="subhead">
          {copy.checkConnection}
        </Txt>
      ) : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  list: { paddingHorizontal: space[4] },
  notice: { gap: space[3] },
  title: { flex: 1 },
})
