import { describe, expect, it, jest } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { backToTab } from '@/features/wallet/use-back-to-opener'
import { openerTab } from '@/features/wallet/util/opener-tab'

jest.mock('expo-router', () => ({ useFocusEffect: () => undefined, useNavigation: () => undefined }))

// Back from the swap or an asset page that a chat or Lens opened returns there, not to Money's home.

const src = (path: string) => readFileSync(join(__dirname, '..', '..', '..', path), 'utf8')

describe('the tab that opened a Money screen', () => {
  it('believes only the chat and Lens tabs', () => {
    expect(openerTab('chats')).toBe('chats')
    expect(openerTab('lunko')).toBe('lunko')
    expect(openerTab(['chats', 'lunko'])).toBe('chats')
    for (const other of [undefined, '', '(wallet)', 'settings', 'Chats', 'chats/person', '/chats']) {
      expect(openerTab(other)).toBeNull()
    }
  })

  it('goes back to that tab, keeping its open chat, and drops the screen from Money', () => {
    const steps: string[] = []
    const navigation = (routeNames: string[], stack = ['index', 'swap']) => ({
      getParent: () => ({
        getState: () => ({ routeNames }),
        navigate: (name: string) => void steps.push(`tab ${name}`),
      }),
      getState: () => ({ routes: stack }),
      goBack: () => void steps.push('pop'),
      dispatch: (action: { payload: { name: string }; type: string }) =>
        void steps.push(`${action.type} ${action.payload.name}`),
    })
    backToTab(navigation(['chats', '(wallet)', 'lunko', 'settings']), 'chats')
    expect(steps).toEqual(['tab chats', 'pop'])
    steps.length = 0
    // Lens switched off since: the ordinary back step.
    backToTab(navigation(['chats', '(wallet)', 'settings']), 'lunko')
    expect(steps).toEqual(['pop'])
  })

  it('leaves Money on its home when the chat opened the screen before Money was ever shown', () => {
    const steps: string[] = []
    backToTab(
      {
        getParent: () => ({
          getState: () => ({ routeNames: ['chats', '(wallet)'] }),
          navigate: (name) => void steps.push(`tab ${name}`),
        }),
        getState: () => ({ routes: ['swap'] }),
        goBack: () => void steps.push('pop'),
        dispatch: (action) => void steps.push(`${action.type} ${action.payload.name}`),
      },
      'chats',
    )
    expect(steps).toEqual(['tab chats', 'REPLACE index'])
  })

  it('is set by every opener in a chat and in Lens, and read by both Money routes', () => {
    expect(src('features/chats/ui/chat-ui-conversation.tsx')).toMatch(
      /opener: 'chats',\s*\},\s*pathname: '\/\(wallet\)\/swap'/,
    )
    const group = src('features/spaces/ui/space-group-chat.tsx')
    expect(group).toMatch(/opener: 'chats',\s*\},\s*pathname: '\/\(wallet\)\/swap'/)
    expect(group).toMatch(/symbol: 'SKR' \},\s*'chats',\s*\)/)
    expect(src('features/spaces/ui/space-channel-view.tsx')).toMatch(/symbol: 'SKR' \},\s*'chats',\s*\)/)
    expect(src('features/chats/ui/chat-ui-living-card.tsx')).toContain(
      "{ asset: undefined, chat: 'chats', screen: 'lunko' }",
    )
    for (const route of ['app/(wallet)/swap.tsx', 'app/(wallet)/asset.tsx']) {
      expect(src(route)).toContain('useBackToOpener(')
      expect(src(route)).toContain('onBack={back}')
    }
    const swap = src('features/swap/swap-feature-screen.tsx')
    expect(swap).not.toContain('onPress={() => router.back()}')
    expect(swap).toContain('onDone={onBack ?? (() => router.back())}')
  })
})
