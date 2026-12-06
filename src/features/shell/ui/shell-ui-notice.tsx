import { Alert } from 'heroui-native/alert'
import { useEffect } from 'react'

import { useDeveloperMode } from '@/features/dev/dev-mode'
import { ShellUiInfo } from '@/features/shell/ui/shell-ui-info'

/**
 * A short notice in plain words: what happened and what to do, never an error code (B-09). The
 * technical reason goes to the device log, and developer mode also shows it under (i).
 */
export function ShellUiNotice({
  description,
  detail,
  status,
  title,
}: {
  description: string
  detail?: string | null
  status: 'danger' | 'success' | 'warning'
  title: string
}) {
  const developerMode = useDeveloperMode()

  useEffect(() => {
    if (detail) console.warn(`${title}:`, detail)
  }, [detail, title])

  return (
    <Alert status={status}>
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{title}</Alert.Title>
        <Alert.Description>{description}</Alert.Description>
      </Alert.Content>
      {developerMode && detail ? (
        <ShellUiInfo accessibilityLabel="Reason" rows={[{ label: 'Reason', value: detail }]} title={title} />
      ) : null}
    </Alert>
  )
}
