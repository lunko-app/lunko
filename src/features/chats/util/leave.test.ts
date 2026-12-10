import { describe, expect, it, jest } from '@jest/globals'

import { leaveToChats } from './leave'

function fakeRouter(canGoBack: boolean) {
  return { back: jest.fn(), canGoBack: () => canGoBack, replace: jest.fn() }
}

describe('leaveToChats', () => {
  it('steps back when a screen is behind', () => {
    const router = fakeRouter(true)
    leaveToChats(router)
    expect(router.back).toHaveBeenCalledTimes(1)
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('opens Chats when the link opened this screen on its own', () => {
    const router = fakeRouter(false)
    leaveToChats(router)
    expect(router.back).not.toHaveBeenCalled()
    expect(router.replace).toHaveBeenCalledWith('/chats')
  })
})
