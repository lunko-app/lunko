import { lazy } from 'react'

const SettingsPane = lazy(() => import('@/desktop/panes/settings-pane'))

export default function Settings() {
  return <SettingsPane />
}
