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
  /**
   * Sets the account's recovery key: the device key and the recovery key sign. On the move from a code of
   * 1.1.1–1.2.0 the next device key signs too, and Edge revokes the signing one; `next: -` otherwise.
   */
  recoverySet: (recovery: string, next: string | null, nonce: string) =>
    `LUNKO recovery set v1\nrecovery: ${recovery}\nnext: ${next ?? '-'}\nnonce: ${nonce}`,
  /** Replaces the recovery key: the device key, the new recovery key and the one it replaces sign. */
  recoveryReplace: (recovery: string, replaces: string, nonce: string) =>
    `LUNKO recovery replace v1\nrecovery: ${recovery}\nreplaces: ${replaces}\nnonce: ${nonce}`,
  /** A new device joins the account its recovery key holds; the @name only to take it back from a hold. */
  accountRestore: (recovery: string, handle: string | null, nonce: string) =>
    `LUNKO account restore v1\nrecovery: ${recovery}\nhandle: ${handle ?? '-'}\nnonce: ${nonce}`,
  /** A device of the account offers the new device `device` (its key, from the QR) the text to sign. */
  deviceOffer: (device: string, sha256: string, mac: string, nonce: string) =>
    `LUNKO device offer v1\ndevice: ${device}\nsha256: ${sha256}\nmac: ${mac}\nnonce: ${nonce}`,
  /** The device that made an offer reads the new device's answer to it. */
  deviceOfferRead: (device: string, nonce: string) => `LUNKO device offer read v1\ndevice: ${device}\nnonce: ${nonce}`,
  /** The new device reads the offer made for it (`sha256: -`), or answers with its identity signature. */
  deviceApprove: (sha256: string | null, nonce: string) =>
    `LUNKO device approve v1\nsha256: ${sha256 ?? '-'}\nnonce: ${nonce}`,
  /** Revokes the account's devices, named by their subjects: a device key and the recovery key sign. */
  devicesRevoke: (devices: readonly string[], nonce: string) =>
    `LUNKO devices revoke v1\ndevices: ${devices.join(',')}\nnonce: ${nonce}`,
  /** The signing device leaves its account (sign-out, the panic PIN, deletion on the phone). */
  deviceLeave: (nonce: string) => `LUNKO device leave v1\nnonce: ${nonce}`,
  /**
   * Message alerts of the signing device (`POST /devices/notifications`): `config` reads the client settings,
   * `enable` registers, `disable` removes. `payload` is the hex SHA-256 of the registration fields, '' otherwise.
   */
  notifications: (action: 'enable' | 'disable' | 'config', payload: string, nonce: string) =>
    `LUNKO notifications v1\naction: ${action}\npayload: ${payload}\nnonce: ${nonce}`,
  /** Lists the devices of the signing device's account. */
  devicesList: (nonce: string) => `LUNKO devices v1\nnonce: ${nonce}`,
} as const
