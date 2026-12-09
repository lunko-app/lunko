import { useLocalSearchParams } from 'expo-router'
import { Stack } from 'expo-router/stack'

import { isReaderLanguage } from '@/features/chats/util/reader-language'
import { OnboardingFeature } from '@/features/onboarding/onboarding-feature'

// `lunko://tools/welcome?code=de` shows sign-in in a language without signing out, so a tester sees every interface
// language's first screen (DECISIONS G-12). Its last button signs up for real: the preview is for looking. Developer
// mode only.

export default function WelcomePreview() {
  const { code } = useLocalSearchParams<{ code?: string }>()
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <OnboardingFeature
        initialLanguage={typeof code === 'string' && isReaderLanguage(code) ? code : undefined}
        key={typeof code === 'string' ? code : 'phone'}
      />
    </>
  )
}
