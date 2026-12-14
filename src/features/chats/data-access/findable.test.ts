import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { $findable, forgetFindable, readFindable, setFindable } from './findable'

// Menu's «Findable by handle»: the switch shows what Edge keeps, waits while Edge answers, and goes back
// with a line when a change did not go through.

const mockEdge = { answers: [] as (boolean | Error)[], asked: [] as (boolean | undefined)[] }

jest.mock('@/features/account/data-access/edge-account', () => ({
  findableOnEdge: async (findable?: boolean) => {
    mockEdge.asked.push(findable)
    const answer = mockEdge.answers.shift()
    if (answer instanceof Error || answer === undefined) throw answer ?? new Error('no answer')
    return answer
  },
}))

beforeEach(() => {
  forgetFindable()
  mockEdge.answers = []
  mockEdge.asked = []
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('Findable by handle', () => {
  it('waits for Edge before it shows a state, then shows what Edge keeps, read once a run', async () => {
    expect($findable.get()).toMatchObject({ asked: false, known: false })
    mockEdge.answers = [true]
    const reading = readFindable()
    expect($findable.get().busy).toBe(true)
    await reading
    expect($findable.get()).toMatchObject({ asked: true, busy: false, known: true, on: true })
    await readFindable()
    expect(mockEdge.asked).toEqual([undefined])
  })

  it('after a read that failed, shows off and asks again the next time', async () => {
    mockEdge.answers = [new Error('offline')]
    await readFindable()
    expect($findable.get()).toMatchObject({ asked: true, known: false, on: false })
    mockEdge.answers = [false]
    await readFindable()
    expect(mockEdge.asked).toEqual([undefined, undefined])
    expect($findable.get()).toMatchObject({ known: true, on: false })
  })

  it('moves at once on a tap and keeps what Edge answers', async () => {
    mockEdge.answers = [false, true]
    await readFindable()
    const setting = setFindable(true)
    expect($findable.get()).toMatchObject({ busy: true, on: true })
    await setting
    expect($findable.get()).toMatchObject({ busy: false, failed: false, on: true })
    expect(mockEdge.asked).toEqual([undefined, true])
  })

  it('goes back with a line when the change did not reach Edge', async () => {
    mockEdge.answers = [false, new Error('offline')]
    await readFindable()
    await setFindable(true)
    expect($findable.get()).toMatchObject({ busy: false, failed: true, on: false })
  })

  it('forgets everything for another account on this phone', async () => {
    mockEdge.answers = [true]
    await readFindable()
    forgetFindable()
    expect($findable.get()).toEqual({ asked: false, busy: false, failed: false, known: false, on: false })
  })
})
