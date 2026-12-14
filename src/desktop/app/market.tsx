import { lazy } from 'react'

const MarketPane = lazy(() => import('@/desktop/panes/market-pane'))

export default function Market() {
  return <MarketPane />
}
