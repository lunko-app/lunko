import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { $seekerAdmissions, useCommunitySpace } from '@/features/spaces/data-access/spaces-directory'
import { SpaceChannelView } from '@/features/spaces/ui/space-channel-view'
import { SpaceGroupChatView } from '@/features/spaces/ui/space-group-chat'
import { SpaceSeekerGateView } from '@/features/spaces/ui/space-seeker-gate'
import { SpaceVoiceRoomView } from '@/features/spaces/ui/space-voice-room'
import { useCopy } from '@/i18n/language'
import { IconButton } from '@/ui/button'
import { space, usePalette } from '@/ui/look'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

export function SpaceFeatureScreen({ spaceId }: { spaceId: string }) {
  const router = useRouter()
  const palette = usePalette()
  const chatsCopy = useCopy(CHATS_COPY)
  const item = useCommunitySpace(spaceId)
  const admissions = useStore($seekerAdmissions)

  if (!item) {
    return (
      <View style={[styles.invalid, { backgroundColor: palette.canvas }]}>
        <Card style={styles.notice}>
          <Txt variant="bodyStrong">{chatsCopy.notOpened}</Txt>
          <IconButton accessibilityLabel={chatsCopy.back} icon="caret-left" onPress={() => router.back()} />
        </Card>
      </View>
    )
  }

  const requiresSeekerGate = item.metadata.access === 'seeker_sgt' || item.metadata.access === 'seeker_sgt_or_skr'
  const isCreator = item.selfRole === 'superadmin' || item.selfRole === 'admin'
  const isAdmitted = isCreator || Boolean(admissions[item.conversationId])

  if (requiresSeekerGate && !isAdmitted) {
    return <SpaceSeekerGateView onAdmitted={() => undefined} onBack={() => router.back()} space={item} />
  }

  if (item.kind === 'channel') {
    return <SpaceChannelView onBack={() => router.back()} space={item} />
  }

  if (item.kind === 'room') {
    return <SpaceVoiceRoomView onBack={() => router.back()} space={item} />
  }

  return <SpaceGroupChatView onBack={() => router.back()} space={item} />
}

const styles = StyleSheet.create({
  invalid: { flex: 1, justifyContent: 'center', padding: space[6] },
  notice: { alignItems: 'center', gap: space[3] },
})
