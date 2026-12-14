import { describe, expect, it } from '@jest/globals'

import type { MessagingText } from '@/adapters/messaging/xmtp'

import { afterQueue, withoutEcho } from './outgoing'

const text = (id: string, words: string): MessagingText => ({
  conversationId: '',
  fromMe: true,
  id,
  peerInboxId: 'peer',
  senderInboxId: 'me',
  sentAt: new Date(0),
  text: words,
})

describe('texts on their way out', () => {
  it('lets the first text with the same words go when the server copy arrives', () => {
    const outgoing = [text('o1', 'ok'), text('o2', 'ok'), text('o3', 'later')]
    expect(withoutEcho(outgoing, text('server', 'ok')).map((item) => item.id)).toEqual(['o2', 'o3'])
    expect(withoutEcho(outgoing, text('server', 'other'))).toBe(outgoing)
  })

  it('sends one text after another, and a failed one does not stop the next', async () => {
    const order: string[] = []
    let finishFirst: (() => void) | undefined
    const first = afterQueue(Promise.resolve(), async () => {
      order.push('first starts')
      await new Promise<void>((resolve) => {
        finishFirst = resolve
      })
      order.push('first fails')
      throw new Error('no network')
    })
    const second = afterQueue(first.queue, async () => {
      order.push('second starts')
      return 'sent'
    })
    await Promise.resolve()
    expect(order).toEqual(['first starts'])
    finishFirst?.()
    await expect(first.done).rejects.toThrow('no network')
    await expect(second.done).resolves.toBe('sent')
    expect(order).toEqual(['first starts', 'first fails', 'second starts'])
  })
})
