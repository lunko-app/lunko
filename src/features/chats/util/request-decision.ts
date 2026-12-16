import { formatError } from '@/features/wallet/util/format-error'

/** A message request's two choices. */
export type Decision = 'accept' | 'delete'

/** Which choice is on its way to the server, and which one last failed to get there. */
export interface DecisionState {
  deciding: Decision | null
  failed: Decision | null
}

export const NO_DECISION: DecisionState = { deciding: null, failed: null }

/**
 * Runs a request's choices one at a time: the state says which choice is on its way, then clears, or
 * names the choice that did not get through so the screen can say so. A second tap while a choice is
 * on its way does nothing, even before the screen has drawn the busy button.
 */
export function decisionRunner(update: (state: DecisionState) => void) {
  let busy = false
  return async function run(choice: Decision, work: () => Promise<void>): Promise<void> {
    if (busy) return
    busy = true
    update({ deciding: choice, failed: null })
    try {
      await work()
      update(NO_DECISION)
    } catch (error) {
      console.warn('[chat] request not decided:', formatError(error))
      update({ deciding: null, failed: choice })
    } finally {
      busy = false
    }
  }
}
