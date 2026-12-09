import { Redirect, useLocalSearchParams } from 'expo-router'
import { useEffect } from 'react'

import { saveAccount, useAccount } from '@/features/account/data-access/account-store'
import { isReaderLanguage } from '@/features/chats/util/reader-language'

// `lunko://tools/language?code=de` changes the language the person reads in, and with it the interface (DECISIONS
// G-12), so a tester walks every interface language without signing in again. Developer mode only: the build for
// people has no tool routes at all (metro.config.js). No state of its own: the Tools tab keeps this screen, and the next
// link only changes its code.

export default function LanguageTool() {
  const { code } = useLocalSearchParams<{ code?: string }>()
  const account = useAccount()
  const wanted = typeof code === 'string' && isReaderLanguage(code) ? code : null
  const profile = account.status === 'ready' ? account.profile : null

  useEffect(() => {
    if (profile && wanted && profile.language !== wanted) void saveAccount({ ...profile, language: wanted })
  }, [profile, wanted])

  if (!wanted || (profile && profile.language === wanted)) return <Redirect href="/chats" />
  return null
}
