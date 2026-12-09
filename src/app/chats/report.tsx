import { useLocalSearchParams } from 'expo-router'

import { SafetyFeatureReport } from '@/features/safety/safety-feature-report'

export default function ReportPerson() {
  const { block, inbox } = useLocalSearchParams<{ block?: string; inbox?: string }>()
  const first = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value)
  return <SafetyFeatureReport block={first(block) === '1'} inboxId={first(inbox) ?? ''} />
}
