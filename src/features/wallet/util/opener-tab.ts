/** The tabs that open a Money screen (the swap, an asset page) from outside Money: a chat, and Lens. */
export const OPENER_TABS = ['chats', 'lunko'] as const
export type OpenerTab = (typeof OPENER_TABS)[number]

/**
 * The tab a Money screen was opened from, as the opener wrote it in the address (`from`), or null when Money itself
 * opened it or the value is anything else: a link can carry any text, and only these two tabs are believed.
 */
export function openerTab(from: string | string[] | undefined): OpenerTab | null {
  const value = Array.isArray(from) ? from[0] : from
  return OPENER_TABS.find((tab) => tab === value) ?? null
}
