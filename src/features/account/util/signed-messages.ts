// The texts a device key signs for Lunko Edge, word for word as Edge rebuilds them before it
// checks a signature (server/edge/src/auth.ts). Every text names its purpose, so a signature for
// one action never works for another.

export const SIGNED_MESSAGE = {
  nameClaim: (handle: string, nonce: string) => `LUNKO name claim v1\nhandle: ${handle}\nnonce: ${nonce}`,
  messagingToken: (nonce: string) => `LUNKO messaging token v1\nnonce: ${nonce}`,
} as const
