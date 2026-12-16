import { describe, expect, it, jest } from '@jest/globals'

import { decisionRunner, type DecisionState } from '@/features/chats/util/request-decision'

function runner() {
  const states: DecisionState[] = []
  return { run: decisionRunner((state) => states.push(state)), states }
}

describe('a message request choice', () => {
  it('shows the choice on its way, then clears once the server took it', async () => {
    const { run, states } = runner()
    await run('accept', async () => undefined)
    expect(states).toEqual([
      { deciding: 'accept', failed: null },
      { deciding: null, failed: null },
    ])
  })

  it('names the choice that did not get through and keeps the request open', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { run, states } = runner()
    const leave = jest.fn()
    await run('delete', async () => {
      throw new Error('offline')
    }).then(leave)
    expect(states).toEqual([
      { deciding: 'delete', failed: null },
      { deciding: null, failed: 'delete' },
    ])
    // The run itself never throws: the screen stays and shows the line.
    expect(leave).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('ignores a second tap while a choice is on its way, and takes the next one after', async () => {
    const { run, states } = runner()
    let finish: () => void = () => undefined
    const first = run('accept', () => new Promise<void>((resolve) => (finish = resolve)))
    const work = jest.fn(async () => undefined)
    await run('delete', work)
    expect(work).not.toHaveBeenCalled()
    finish()
    await first
    await run('delete', work)
    expect(work).toHaveBeenCalledTimes(1)
    expect(states.map((state) => state.deciding)).toEqual(['accept', null, 'delete', null])
  })

  it('clears an earlier failure when the person tries again', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { run, states } = runner()
    await run('accept', async () => {
      throw new Error('offline')
    })
    await run('accept', async () => undefined)
    expect(states.at(-2)).toEqual({ deciding: 'accept', failed: null })
    expect(states.at(-1)).toEqual({ deciding: null, failed: null })
    warn.mockRestore()
  })
})
