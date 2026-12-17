import { describe, expect, it } from '@jest/globals'

import { SIGNED_MESSAGE } from '@/features/account/util/signed-messages'

type Texts = Record<string, (...values: unknown[]) => string>
// Edge's own module, read at run time: the app's type check does not follow the server's imports.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const EDGE = (require('../../../../server/edge/src/auth') as { SIGNED_MESSAGE: Texts }).SIGNED_MESSAGE

// The phone's texts must be Edge's, word for word: a signature over a different text is refused. Every
// text the phone signs is built here by both sides from the same arguments.

const ARGUMENTS: Record<keyof typeof SIGNED_MESSAGE, unknown[]> = {
  accountDelete: ['olena_k', 'n1'],
  accountRestore: ['ab'.repeat(32), null, 'n1'],
  deviceApprove: [null, 'n1'],
  deviceLeave: ['n1'],
  deviceOffer: ['cd'.repeat(32), 'ef'.repeat(32), '01'.repeat(32), 'n1'],
  deviceOfferRead: ['cd'.repeat(32), 'n1'],
  devicesList: ['n1'],
  notifications: ['enable', 'ef'.repeat(32), 'n1'],
  devicesRevoke: [['k1_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'k1_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'], 'n1'],
  feedback: ['ab'.repeat(32), 'n1'],
  findable: ['read', 'n1'],
  inboxBind: ['olena_k', 'inbox', 'n1'],
  inboxCheck: ['olena_k', 'inbox', 'n1'],
  messagingToken: ['n1'],
  nameClaim: ['olena_k', 'n1'],
  nameFind: ['olena_k', 'n1'],
  recoveryReplace: ['ab'.repeat(32), 'cd'.repeat(32), 'n1'],
  recoverySet: ['ab'.repeat(32), 'cd'.repeat(32), 'n1'],
  report: ['inbox', 'ab'.repeat(32), 'n1'],
  seekerBadge: [true, 'n1'],
  walletBind: ['So11111111111111111111111111111111111111112', 'n1'],
  walletUnbind: ['n1'],
}

describe('the texts a device signs', () => {
  it.each(Object.keys(SIGNED_MESSAGE) as (keyof typeof SIGNED_MESSAGE)[])('%s is Edge’s text', (name) => {
    const phone = SIGNED_MESSAGE[name] as (...values: unknown[]) => string
    const edge = EDGE[name]
    expect(edge).toBeDefined()
    expect(phone(...ARGUMENTS[name])).toBe(edge!(...ARGUMENTS[name]))
  })

  it('builds the other forms of the move, the restore and the answer like Edge too', () => {
    expect(SIGNED_MESSAGE.recoverySet('ab', null, 'n')).toBe(EDGE.recoverySet!('ab', null, 'n'))
    expect(SIGNED_MESSAGE.accountRestore('ab', 'olena_k', 'n')).toBe(EDGE.accountRestore!('ab', 'olena_k', 'n'))
    expect(SIGNED_MESSAGE.deviceApprove('ab', 'n')).toBe(EDGE.deviceApprove!('ab', 'n'))
    expect(SIGNED_MESSAGE.seekerBadge(false, 'n')).toBe(EDGE.seekerBadge!(false, 'n'))
  })
})
