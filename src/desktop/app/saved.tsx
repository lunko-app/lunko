import { lazy } from 'react'

const SavedPane = lazy(() => import('@/desktop/panes/saved-pane'))

export default function Saved() {
  return <SavedPane />
}
