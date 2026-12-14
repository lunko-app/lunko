import { describe, expect, it, jest } from '@jest/globals'
import { focusManager } from '@tanstack/react-query'
import { AppState, type AppStateStatus } from 'react-native'

import { followAppFocus } from './query-focus'

describe('timed refreshes and the app in the background', () => {
  it('stop while the app is in the background and run again when it comes back', () => {
    let changed: ((state: AppStateStatus) => void) | undefined
    const remove = jest.fn()
    const listen = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      changed = handler as (state: AppStateStatus) => void
      return { remove }
    })

    followAppFocus()
    changed?.('background')
    expect(focusManager.isFocused()).toBe(false)
    changed?.('active')
    expect(focusManager.isFocused()).toBe(true)

    listen.mockRestore()
  })
})
