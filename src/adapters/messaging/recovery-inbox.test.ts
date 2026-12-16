// The order of the recovery key's inbox steps, on a fake client. The steps against a real messaging server run in
// server/xmtp/e2e (`npm run e2e`); this keeps their rule in CI: no client of this phone's database ever opens with
// the recovery key, so «Replace the key» never takes this phone's installation with the old key.

import { describe, expect, it } from '@jest/globals'

import {
  type InboxClient,
  type InboxIdentity,
  type InboxSigner,
  joinAccountInbox,
  KeyOpensNoInboxError,
  makeAccountInbox,
  type TemporaryInstallations,
} from './recovery-inbox'

type Signer = InboxSigner & { name: string }
const signer = (name: string): Signer => ({
  name,
  identity: async () => ({ identifier: `0x${name}`, kind: 'ethereum' }),
})

type Fake = InboxClient<Signer> & { opener: string; where: 'phone' | 'memory' }

/**
 * One inbox all clients open; what each did goes to `log`. `account`: the account's inbox is there already, made by
 * an old phone that adopted the key. `find`: what the network lookup says, by default whether the inbox holds the
 * identity.
 */
function network(options: { failPhoneOnce?: boolean; account?: boolean; find?: 'inbox' | null } = {}) {
  const log: string[] = []
  const identities: InboxIdentity[] = options.account
    ? [
        { identifier: '0xold', kind: 'ethereum' },
        { identifier: '0xrecovery', kind: 'ethereum' },
      ]
    : []
  const installations: string[] = options.account ? ['old'] : []
  let recovery: InboxIdentity | null = options.account ? { identifier: '0xrecovery', kind: 'ethereum' } : null
  let count = 0
  let failPhone = options.failPhoneOnce ?? false
  const open = async (who: Signer, where: 'phone' | 'memory'): Promise<Fake> => {
    if (where === 'phone' && failPhone) {
      failPhone = false
      throw new Error('the network went away')
    }
    const id = `i${(count += 1)}`
    const identity = await who.identity()
    if (!identities.some((known) => known.identifier === identity.identifier)) identities.push(identity)
    recovery ??= identity
    installations.push(id)
    log.push(`open ${who.name} ${where} ${id}`)
    const client: Fake = {
      changeRecoveryIdentifier: async (by, target) => {
        log.push(`recovery ${target.identifier} by ${(by as Signer).name}`)
        recovery = target
      },
      end: async () => undefined,
      inboxId: 'inbox',
      inboxState: async () => ({
        identities: [...identities],
        installations: installations.map((item) => ({ id: item })),
        recoveryIdentity: recovery!,
      }),
      installationId: id,
      opener: who.name,
      removeAccount: async () => undefined,
      revokeInstallations: async (by, ids) => {
        log.push(`revoke ${ids.join(',')} by ${(by as Signer).name}`)
        for (const item of ids) installations.splice(installations.indexOf(item), 1)
      },
      unsafeAddAccount: async (added) => {
        log.push(`add ${added.name} by ${id}`)
        identities.push(await added.identity())
      },
      unsafeAddAccountSignatureRequest: async () => {
        throw new Error('not used here')
      },
      unsafeApplySignatureRequest: async () => undefined,
      where,
    }
    return client
  }
  const find = async (who: Signer): Promise<string | null> => {
    if (options.find !== undefined) return options.find
    const identity = await who.identity()
    return identities.some((known) => known.identifier === identity.identifier) ? 'inbox' : null
  }
  return { find, installations, log, open }
}

function note(): TemporaryInstallations & { ids: string[]; writes: string[][] } {
  const store = {
    ids: [] as string[],
    writes: [] as string[][],
    async read() {
      return [...store.ids]
    },
    async write(ids: string[]) {
      store.ids = [...ids]
      store.writes.push([...ids])
    },
  }
  return store
}

const keys = { phone: signer('phone'), recovery: signer('recovery') }

describe('the recovery key’s inbox steps', () => {
  it('a new account: this phone makes the inbox, the key becomes its recovery identity by the phone’s signature', async () => {
    const net = network()
    const client = await makeAccountInbox(net.open, keys)
    expect(client.opener).toBe('phone')
    expect(net.log).toEqual(['open phone phone i1', 'add recovery by i1', 'recovery 0xrecovery by phone'])
  })

  it('a new phone: the key opens in memory only, writes its installation down first, and is revoked at the end', async () => {
    const net = network({ account: true })
    const temporaries = note()
    const client = await joinAccountInbox(net.open, keys, 'inbox', temporaries, net.find)
    expect(client.opener).toBe('phone')
    expect(client.where).toBe('phone')
    expect(net.log).toEqual([
      'open recovery memory i1',
      'add phone by i1',
      'open phone phone i2',
      'revoke i1 by recovery',
    ])
    // Written before the phone joined, cleared after the revocation.
    expect(temporaries.writes).toEqual([['i1'], []])
    expect(net.installations).toEqual(['old', 'i2'])
  })

  it('never opens this phone’s database with the recovery key', async () => {
    const net = network()
    await makeAccountInbox(net.open, keys)
    await joinAccountInbox(net.open, { phone: signer('second'), recovery: keys.recovery }, 'inbox', note(), net.find)
    expect(net.log.filter((line) => line.startsWith('open recovery phone'))).toEqual([])
  })

  it('after a break the next try revokes the temporary installation the break left', async () => {
    const net = network({ account: true, failPhoneOnce: true })
    const temporaries = note()
    await expect(joinAccountInbox(net.open, keys, 'inbox', temporaries, net.find)).rejects.toThrow(
      'the network went away',
    )
    expect(temporaries.ids).toEqual(['i1'])
    await joinAccountInbox(net.open, keys, 'inbox', temporaries, net.find)
    expect(net.log.at(-1)).toBe('revoke i1,i2 by recovery')
    expect(temporaries.ids).toEqual([])
  })

  it('refuses an inbox the account does not bind, before any client opens', async () => {
    const net = network({ account: true })
    await expect(joinAccountInbox(net.open, keys, 'another', note(), net.find)).rejects.toThrow('another inbox')
    expect(net.log).toEqual([])
  })

  it('a key no inbox holds (back from a deletion): no client opens, so no new inbox is made, and nothing joins', async () => {
    const net = network()
    await expect(joinAccountInbox(net.open, keys, null, note(), net.find)).rejects.toBeInstanceOf(KeyOpensNoInboxError)
    expect(net.log).toEqual([])
  })

  it('an inbox with the key’s identity alone is no account: its temporary installation goes, nothing joins', async () => {
    const net = network({ find: 'inbox' })
    const temporaries = note()
    await expect(joinAccountInbox(net.open, keys, null, temporaries, net.find)).rejects.toBeInstanceOf(
      KeyOpensNoInboxError,
    )
    expect(net.log).toEqual(['open recovery memory i1', 'revoke i1 by recovery'])
    expect(temporaries.writes).toEqual([])
  })
})
