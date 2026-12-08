import { useLocalSearchParams } from 'expo-router'

import { ChatsFeaturePerson } from '@/features/chats/chats-feature-person'

export default function PersonChat() {
  const { inbox } = useLocalSearchParams<{ inbox?: string }>()
  return <ChatsFeaturePerson inboxId={(Array.isArray(inbox) ? inbox[0] : inbox) ?? ''} />
}
