import { Redirect, useLocalSearchParams } from 'expo-router'
import { useEffect } from 'react'

import { saveAccount, useAccount } from '@/features/account/data-access/account-store'
import { cleanDisplayName } from '@/features/account/util/profile'
import { refreshChats } from '@/features/chats/data-access/chat-directory'

// `lunko://tools/name?n=Olena` sets the name friends see (T-216), and with the next refresh it goes to
// every accepted chat; an empty `n` takes the name away. A tester checks a name and its change without
// signing up again. Developer mode only: the build for people has no tool routes at all
// (metro.config.js). No state of its own, like the language link.

export default function NameTool() {
  const { n } = useLocalSearchParams<{ n?: string }>()
  const account = useAccount()
  const profile = account.status === 'ready' ? account.profile : null
  const wanted = typeof n === 'string' ? n : null
  const done = profile !== null && wanted !== null && profile.displayName === cleanDisplayName(wanted, profile.handle)

  useEffect(() => {
    if (!profile || wanted === null || done) return
    void saveAccount({ ...profile, displayName: wanted }).then(() => refreshChats())
  }, [done, profile, wanted])

  if (wanted === null || done) return <Redirect href="/chats" />
  return null
}
