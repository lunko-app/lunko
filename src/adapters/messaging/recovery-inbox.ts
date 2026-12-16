/**
 * The inbox steps of the recovery key, apart from any one messaging SDK: the phone's (react-native-sdk) and
 * Node's (node-sdk) clients of the same version both fit the types below, so the check against a real
 * messaging server (`server/xmtp/e2e`) runs this very code. Nothing here may import: Node reads the file as is.
 */

/** An identity as the messaging SDKs describe it. */
export type InboxIdentity = { readonly kind: string; readonly identifier: string }

/** What these steps need from a signer: the rest goes to the client as is. */
export interface InboxSigner {
  identity(): Promise<InboxIdentity>
}

/** The client's request to add an identity, signed by that identity elsewhere (a device joining by QR). */
export interface AddIdentityRequest {
  signatureText(): Promise<string>
  addSignature(signature: { kind: 'ecdsa'; value: Uint8Array }): Promise<void>
}

/** What these steps need from a client of the inbox. */
export interface InboxClient<S extends InboxSigner, R extends AddIdentityRequest = AddIdentityRequest> {
  readonly inboxId: string
  readonly installationId: string
  inboxState(refreshFromNetwork: boolean): Promise<{
    identities: readonly InboxIdentity[]
    installations: readonly { id: string }[]
    recoveryIdentity: InboxIdentity
  }>
  unsafeAddAccount(signer: S, allowInboxReassign: boolean): Promise<void>
  changeRecoveryIdentifier(signer: S, identity: InboxIdentity): Promise<void>
  removeAccount(recoverySigner: S, identity: InboxIdentity): Promise<void>
  revokeInstallations(signer: S, ids: string[]): Promise<void>
  unsafeAddAccountSignatureRequest(identity: InboxIdentity, allowInboxReassign: boolean): Promise<R>
  unsafeApplySignatureRequest(request: R): Promise<void>
  end(): Promise<void>
}

export const sameIdentity = (one: InboxIdentity, other: InboxIdentity) =>
  one.kind === other.kind && one.identifier.toLowerCase() === other.identifier.toLowerCase()

/** Adds `signer`'s identity to the client's inbox, unless it is there already. */
export async function addIdentityOnce<S extends InboxSigner>(client: InboxClient<S>, signer: S): Promise<void> {
  const identity = await signer.identity()
  const state = await client.inboxState(true)
  if (!state.identities.some((known) => sameIdentity(known, identity))) await client.unsafeAddAccount(signer, false)
}

/** How the steps open a client: with this phone's own database, or in memory only (a client kept nowhere). */
export type OpenClient<S extends InboxSigner, C extends InboxClient<S>> = (
  signer: S,
  where: 'phone' | 'memory',
) => Promise<C>

export type InboxKeys<S extends InboxSigner> = {
  /** This phone's messaging identity. */
  phone: S
  /** The account's recovery identity. */
  recovery: S
}

/**
 * Where a client's installation hangs matters: in XMTP an identity that leaves the inbox takes the installations it
 * added with it. So no installation of a phone hangs on the recovery identity, which «Replace the key» sends away:
 * a phone's installation is always its own identity's.
 */

/**
 * A new account's inbox: this phone's identity makes it, so this phone's installation is that identity's, and the
 * recovery key's identity joins and becomes the recovery identity (`adoptRecovery`). Edge links such an inbox with
 * this phone's signature: it is the inbox's first identity. Returns the client of this phone's database, open.
 */
export async function makeAccountInbox<S extends InboxSigner, C extends InboxClient<S>>(
  open: OpenClient<S, C>,
  keys: InboxKeys<S>,
): Promise<C> {
  const client = await open(keys.phone, 'phone')
  try {
    await adoptRecovery(client, keys)
    return client
  } catch (error) {
    await client.end().catch(() => undefined)
    throw error
  }
}

/** The temporary installations of `joinAccountInbox` a break left in the inbox: the next try revokes them. */
export type TemporaryInstallations = {
  read(): Promise<string[]>
  write(ids: string[]): Promise<void>
}

/**
 * The account's inbox on a new phone, by the recovery key. A client of the key's identity, kept in memory only,
 * opens the inbox the key guards — it must be `expectedInboxId`; null when Edge knows none (an account back from a
 * deletion: Edge then links the inbox by its mark) — and adds this phone's identity. This phone then
 * opens the inbox with its own identity, so its installation is that identity's, and the key revokes the temporary
 * installation. Its id is written down before the phone's identity joins, so a try after a break revokes it too.
 * Returns the client of this phone's database, open.
 */
export async function joinAccountInbox<S extends InboxSigner, C extends InboxClient<S>>(
  open: OpenClient<S, C>,
  keys: InboxKeys<S>,
  expectedInboxId: string | null,
  temporaries: TemporaryInstallations,
): Promise<C> {
  const temporary = await open(keys.recovery, 'memory')
  try {
    if (expectedInboxId !== null && temporary.inboxId !== expectedInboxId) {
      throw new Error('the recovery key opens another inbox than the account binds')
    }
    const pending = [...new Set([...(await temporaries.read()), temporary.installationId])]
    await temporaries.write(pending)
    await addIdentityOnce(temporary, keys.phone)
    const client = await open(keys.phone, 'phone')
    try {
      if (client.inboxId !== temporary.inboxId) throw new Error('this phone opened another inbox than the key guards')
      const state = await client.inboxState(true)
      const left = pending.filter((id) => state.installations.some((item) => item.id === id))
      if (left.length > 0) await client.revokeInstallations(keys.recovery, left)
      await temporaries.write([])
      return client
    } catch (error) {
      await client.end().catch(() => undefined)
      throw error
    }
  } finally {
    await temporary.end().catch(() => undefined)
  }
}

/**
 * The move of an inbox this phone's identity made (1.1.1–1.2.0) to a recovery key: the key's identity joins and
 * becomes the recovery identity. This phone's identity is the recovery identity until then, so it signs the change.
 */
export async function adoptRecovery<S extends InboxSigner>(client: InboxClient<S>, keys: InboxKeys<S>): Promise<void> {
  const target = await keys.recovery.identity()
  const state = await client.inboxState(true)
  if (sameIdentity(state.recoveryIdentity, target)) return
  if (!state.identities.some((known) => sameIdentity(known, target))) {
    await client.unsafeAddAccount(keys.recovery, false)
  }
  await client.changeRecoveryIdentifier(keys.phone, target)
}

/**
 * Replaces the recovery identity `oldKey` with `newKey`: the new one joins and becomes the recovery identity, and
 * the old one leaves, so the old key opens nothing any more. Each step is skipped once done: a break goes on.
 */
export async function replaceRecovery<S extends InboxSigner>(
  client: InboxClient<S>,
  oldKey: S,
  newKey: S,
): Promise<void> {
  const [previous, target] = await Promise.all([oldKey.identity(), newKey.identity()])
  const state = await client.inboxState(true)
  if (!state.identities.some((known) => sameIdentity(known, target))) await client.unsafeAddAccount(newKey, false)
  if (!sameIdentity(state.recoveryIdentity, target)) await client.changeRecoveryIdentifier(oldKey, target)
  const after = await client.inboxState(true)
  if (after.identities.some((known) => sameIdentity(known, previous))) await client.removeAccount(newKey, previous)
}

/**
 * Locks every other device out with the recovery key: their installations are revoked and their identities leave,
 * so none of them opens a new installation. This phone's identity and the recovery identity stay.
 */
export async function revokeOthers<S extends InboxSigner>(client: InboxClient<S>, keys: InboxKeys<S>): Promise<void> {
  const [target, own, state] = await Promise.all([
    keys.recovery.identity(),
    keys.phone.identity(),
    client.inboxState(true),
  ])
  const others = state.installations.map((item) => item.id).filter((id) => id !== client.installationId)
  if (others.length > 0) await client.revokeInstallations(keys.recovery, others)
  for (const identity of state.identities) {
    if (sameIdentity(identity, own) || sameIdentity(identity, target)) continue
    await client.removeAccount(keys.recovery, identity)
  }
}

/**
 * The account's device adds a joining device's identity (`address`): the text goes to that device, which signs
 * it; `finish` applies that signature.
 */
export async function startLink<S extends InboxSigner, R extends AddIdentityRequest>(
  client: InboxClient<S, R>,
  address: string,
): Promise<{ text: string; finish(signature: Uint8Array): Promise<void> }> {
  const request = await client.unsafeAddAccountSignatureRequest({ identifier: address, kind: 'ethereum' }, false)
  const text = await request.signatureText()
  return {
    text,
    async finish(signature) {
      await request.addSignature({ kind: 'ecdsa', value: signature })
      await client.unsafeApplySignatureRequest(request)
    },
  }
}
