import { useSyncExternalStore } from 'react'

import { isWiping, onWipeGuard } from '@/features/account/data-access/wipe-guard'

/** Whether this phone is being wiped right now: the welcome screen's buttons wait until it is over. */
export function useWiping(): boolean {
  return useSyncExternalStore(onWipeGuard, isWiping, isWiping)
}
