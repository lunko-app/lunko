/** The part of the router a screen needs to step back. */
export interface BackRouter {
  canGoBack(): boolean
  back(): void
  replace(href: '/chats'): void
}

/**
 * The way out of a screen a link may have opened on its own (T-212): back where the person came from,
 * or Chats when nothing is behind, as after an invite that waited for sign-in or opened LUNKO itself.
 */
export function leaveToChats(router: BackRouter): void {
  if (router.canGoBack()) router.back()
  else router.replace('/chats')
}
