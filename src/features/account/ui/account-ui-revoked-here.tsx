import { useRevokedHere } from '@/features/account/data-access/revoked-here'
import { DEVICES_COPY } from '@/features/account/devices-copy'
import { AccountUiStatusLine } from '@/features/account/ui/account-ui-enter-key'
import { useCopy } from '@/i18n/language'
import { usePalette } from '@/ui/look'
import { Card } from '@/ui/surface'

/** On a phone revoked with the recovery key: that no new messages come here, and what stays. Else nothing. */
export function AccountUiRevokedHere() {
  const copy = useCopy(DEVICES_COPY)
  const palette = usePalette()
  if (!useRevokedHere()) return null
  return (
    <Card>
      <AccountUiStatusLine color={palette.semantic.warning.fg} icon="warning-circle">
        {copy.revokedHere}
      </AccountUiStatusLine>
    </Card>
  )
}
