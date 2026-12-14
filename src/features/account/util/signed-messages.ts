// The texts a device key signs for Lunko Edge, word for word as Edge rebuilds them before it
// checks a signature (server/edge/src/auth.ts). Every text names its purpose, so a signature for
// one action never works for another.

export const SIGNED_MESSAGE = {
  nameClaim: (handle: string, nonce: string) => `LUNKO name claim v1\nhandle: ${handle}\nnonce: ${nonce}`,
  messagingToken: (nonce: string) => `LUNKO messaging token v1\nnonce: ${nonce}`,
  /** Signed over the wallet sign-in nonce, so that the wallet and the device agree on one binding. */
  walletBind: (address: string, nonce: string) => `LUNKO wallet bind v1\naddress: ${address}\nnonce: ${nonce}`,
  walletUnbind: (nonce: string) => `LUNKO wallet unbind v1\nnonce: ${nonce}`,
  seekerBadge: (show: boolean, nonce: string) => `LUNKO seeker badge v1\nshow: ${show ? 'yes' : 'no'}\nnonce: ${nonce}`,
  /**
   * Signed twice, by the device key and by the messaging identity key, so that Edge links a @name
   * only to an inbox whose key the same phone holds.
   */
  inboxBind: (handle: string, inboxId: string, nonce: string) =>
    `LUNKO inbox bind v1\nhandle: ${handle}\ninbox: ${inboxId}\nnonce: ${nonce}`,
  /** An account asks whether `inboxId` is @handle's; Edge answers only accounts, and counts them. */
  inboxCheck: (handle: string, inboxId: string, nonce: string) =>
    `LUNKO inbox check v1\nhandle: ${handle}\ninbox: ${inboxId}\nnonce: ${nonce}`,
  /** Deletes the account of the key that signs; Edge deletes only the @name this key holds. */
  accountDelete: (handle: string, nonce: string) => `LUNKO account delete v1\nhandle: ${handle}\nnonce: ${nonce}`,
  /** A report: the device key signs the SHA-256 of the report text, so Edge keeps the text the person saw. */
  report: (inboxId: string, sha256: string, nonce: string) =>
    `LUNKO report v1\ninbox: ${inboxId}\nsha256: ${sha256}\nnonce: ${nonce}`,
  /** Feedback to the team: the device key signs the SHA-256 of the feedback text, screenshots included. */
  feedback: (sha256: string, nonce: string) => `LUNKO feedback v1\nsha256: ${sha256}\nnonce: ${nonce}`,
  /** «Findable by handle»: turn it on or off, or only read it. */
  findable: (state: 'on' | 'off' | 'read', nonce: string) => `LUNKO findable v1\nfindable: ${state}\nnonce: ${nonce}`,
  /** A search by exact @name: only an account searches, and the signature binds the name it asks about. */
  nameFind: (handle: string, nonce: string) => `LUNKO name find v1\nhandle: ${handle}\nnonce: ${nonce}`,
} as const
