import { useLocalSearchParams } from 'expo-router'
import { useMemo } from 'react'

import { ChatsFeatureInvite } from '@/features/chats/chats-feature-invite'
import { inviteFromFields } from '@/features/chats/util/invite'

/** Opened by an invite link (`lunko://chats/invite?h=…&i=…&c=…`), the system camera or the QR scanner. */
export default function InviteRoute() {
  const { c, h, i } = useLocalSearchParams<{ c?: string; h?: string; i?: string }>()
  const invite = useMemo(() => inviteFromFields({ c, h, i }), [c, h, i])
  // A second link opened over this screen starts its own check.
  return <ChatsFeatureInvite invite={invite} key={[c, h, i].join('|')} />
}
