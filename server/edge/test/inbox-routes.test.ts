// `POST /inbox/bind` and `POST /names/inbox`: a @name is linked only to an inbox whose key the
// same phone holds, and Edge answers only "is this inbox @name's?", to an account, counted per account.
// The cases follow the four review points: (a) Edge derives the inbox itself, (b) the signed text names
// the @name, the purpose and a challenge that works once, (c) the check needs an account and a limit and
// never puts the inbox in a path or a log, (d) one binding per name, rebound only by the name's owner.

import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createEdgeApp, INBOX_CHECKS_PER_DAY, INBOX_CHECKS_PER_MINUTE } from '../src/app.ts'
import { SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { MemoryInboxStore } from '../src/inboxes.ts'
import { MemoryNameStore } from '../src/names.ts'
import { newIdentity, signAsIdentity, type Identity } from './fake-identity.ts'
import { newKeys, signWith, type Keys } from './fake-mainnet.ts'

const post = (url: string, body: unknown) =>
  fetch(url, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

interface BindParts {
  device: Keys
  identity: Identity
  /** The @name the texts name; the device's own by default. */
  handle: string
  nonce?: string
  inboxId?: string
  /** What the device key signs instead of the binding text. */
  deviceText?: string
  /** What the identity key signs instead of the binding text. */
  identityText?: string
  identitySignature?: string
}

describe('Lunko Edge · @name ↔ inbox', () => {
  let server: Server
  let base = ''
  let clock = Date.parse('2026-12-08T10:00:00Z')
  const lines: string[] = []
  const service = newKeys()

  before(async () => {
    const config = loadConfig({
      RATE_LIMIT_PER_MINUTE: '1000000',
      SERVICE_KEYS: service.hex,
      // The .skr hold is over, so claiming a name reads nothing on mainnet.
      SKR_HOLD_UNTIL: '2026-01-01T00:00:00Z',
    })
    const app = createEdgeApp(config, {
      fetchImpl: async () => {
        throw new Error('these routes call no provider')
      },
      inboxes: new MemoryInboxStore(() => clock),
      log: (line) => lines.push(line),
      names: new MemoryNameStore(),
      now: () => clock,
    })
    server = createServer((req, res) => void app.handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  after(() => server.close())

  async function challenge(): Promise<string> {
    return (await json(await post(`${base}/auth/challenge`, {}))).nonce as string
  }

  /** A device key that holds `handle`. */
  async function account(handle: string): Promise<Keys> {
    const device = newKeys()
    const nonce = await challenge()
    const claimed = await post(`${base}/names`, {
      handle,
      nonce,
      publicKey: device.hex,
      signature: signWith(device, SIGNED_MESSAGE.nameClaim(handle, nonce)).toString('hex'),
    })
    assert.equal(claimed.status, 201)
    return device
  }

  async function bindBody(parts: BindParts) {
    const nonce = parts.nonce ?? (await challenge())
    const inboxId = parts.inboxId ?? parts.identity.inboxId
    const text = SIGNED_MESSAGE.inboxBind(parts.handle, inboxId, nonce)
    return {
      identitySignature: parts.identitySignature ?? signAsIdentity(parts.identity, parts.identityText ?? text),
      inboxId,
      nonce,
      publicKey: parts.device.hex,
      signature: signWith(parts.device, parts.deviceText ?? text).toString('hex'),
    }
  }

  const bind = async (parts: BindParts) => post(`${base}/inbox/bind`, await bindBody(parts))

  async function check(device: Keys, handle: string, inboxId: string, extra: { nonce?: string; text?: string } = {}) {
    const nonce = extra.nonce ?? (await challenge())
    return post(`${base}/names/inbox`, {
      handle,
      inboxId,
      nonce,
      publicKey: device.hex,
      signature: signWith(device, extra.text ?? SIGNED_MESSAGE.inboxCheck(handle, inboxId, nonce)).toString('hex'),
    })
  }

  async function isBound(asker: Keys, handle: string, inboxId: string): Promise<boolean> {
    const answer = await check(asker, handle, inboxId)
    assert.equal(answer.status, 200)
    const body = await json(answer)
    assert.deepEqual(Object.keys(body).sort(), ['bound', 'handle'], 'yes or no, and the name asked about')
    return body.bound as boolean
  }

  async function refused(response: Response, status: number, error: string, label = '') {
    assert.equal(response.status, status, `${label} ${error}`)
    assert.equal((await json(response)).error, error, label)
  }

  describe('(a) Edge derives the inbox from the address that signed', () => {
    it('binds the inbox of the identity key that signed, and answers yes for it', async () => {
      const anna = await account('anna_k')
      const identity = newIdentity()
      const answer = await bind({ device: anna, handle: 'anna_k', identity })
      assert.equal(answer.status, 200)
      const body = await json(answer)
      assert.deepEqual(Object.keys(body).sort(), ['boundAt', 'handle', 'inboxId'])
      assert.equal(body.handle, 'anna_k')
      assert.equal(body.inboxId, identity.inboxId)
      assert.equal(body.boundAt, new Date(clock).toISOString())
      assert.equal(answer.headers.get('cache-control'), 'no-store')
      assert.equal(await isBound(anna, 'anna_k', identity.inboxId), true)
    })

    it('refuses an inbox the signing key does not derive: another person’s, or a made-up one', async () => {
      const bohdan = await account('bohdan_m')
      const mine = newIdentity()
      const someoneElse = newIdentity()
      // Bohdan's own identity key signs, but the request names another person's inbox.
      await refused(
        await bind({ device: bohdan, handle: 'bohdan_m', identity: mine, inboxId: someoneElse.inboxId }),
        400,
        'inbox_not_yours',
      )
      const madeUp = 'ab'.repeat(32)
      await refused(
        await bind({ device: bohdan, handle: 'bohdan_m', identity: mine, inboxId: madeUp }),
        400,
        'inbox_not_yours',
      )
      assert.equal(await isBound(bohdan, 'bohdan_m', someoneElse.inboxId), false)
      assert.equal(await isBound(bohdan, 'bohdan_m', madeUp), false)
      assert.equal(await isBound(bohdan, 'bohdan_m', mine.inboxId), false, 'nothing was bound')
    })

    it('refuses an identity signature over any other text, or in another form', async () => {
      const iryna = await account('iryna_s')
      const identity = newIdentity()
      const nonce = await challenge()
      const otherNonce = await challenge()
      await refused(
        await bind({
          device: iryna,
          handle: 'iryna_s',
          identity,
          identityText: SIGNED_MESSAGE.inboxBind('iryna_s', identity.inboxId, otherNonce),
          nonce,
        }),
        400,
        'inbox_not_yours',
        'another challenge',
      )
      for (const identitySignature of ['ab'.repeat(64), signAsIdentity(identity, 'x').toUpperCase(), '']) {
        const answer = await bind({ device: iryna, handle: 'iryna_s', identity, identitySignature })
        assert.ok([400, 401].includes(answer.status), String(answer.status))
        assert.equal((await json(answer)).error, 'invalid_identity_signature')
      }
      for (const inboxId of [identity.inboxId.toUpperCase(), identity.inboxId.slice(2), 42, null]) {
        const answer = await post(`${base}/inbox/bind`, {
          ...(await bindBody({ device: iryna, handle: 'iryna_s', identity })),
          inboxId,
        })
        await refused(answer, 400, 'invalid_inbox', String(inboxId))
      }
      assert.equal(await isBound(iryna, 'iryna_s', identity.inboxId), false)
    })
  })

  describe('(b) the signed text names the @name, the purpose and a challenge that works once', () => {
    it('binds once per challenge: the same request again is refused', async () => {
      const taras = await account('taras_p')
      const identity = newIdentity()
      const body = await bindBody({ device: taras, handle: 'taras_p', identity })
      assert.equal((await post(`${base}/inbox/bind`, body)).status, 200)
      await refused(await post(`${base}/inbox/bind`, body), 409, 'nonce_used')
    })

    it('takes only a challenge Edge issued and that has not expired', async () => {
      const oksana = await account('oksana_v')
      const identity = newIdentity()
      const real = await challenge()
      const forged = `${real.slice(0, real.lastIndexOf('.'))}.${'A'.repeat(43)}`
      await refused(await bind({ device: oksana, handle: 'oksana_v', identity, nonce: forged }), 401, 'invalid_nonce')
      const old = await challenge()
      clock += 121_000
      await refused(await bind({ device: oksana, handle: 'oksana_v', identity, nonce: old }), 401, 'expired_nonce')
      assert.equal((await bind({ device: oksana, handle: 'oksana_v', identity })).status, 200)
    })

    it('needs the account’s own @name in both signatures', async () => {
      const marko = await account('marko_d')
      await account('sofiia_l')
      const identity = newIdentity()
      // Texts that name another @name: Edge rebuilds the text with the name this key holds.
      await refused(
        await bind({ device: marko, handle: 'sofiia_l', identity }),
        401,
        'invalid_signature',
        'device and identity',
      )
      const nonce = await challenge()
      const ownText = SIGNED_MESSAGE.inboxBind('marko_d', identity.inboxId, nonce)
      await refused(
        await bind({
          device: marko,
          handle: 'marko_d',
          identity,
          nonce,
          identityText: ownText.replace('marko_d', 'sofiia_l'),
        }),
        400,
        'inbox_not_yours',
        'identity signed for another name',
      )
      // An identity signature made for someone else's binding never binds their inbox to this name.
      const sofiiaIdentity = newIdentity()
      const theirNonce = await challenge()
      const theirs = signAsIdentity(
        sofiiaIdentity,
        SIGNED_MESSAGE.inboxBind('sofiia_l', sofiiaIdentity.inboxId, theirNonce),
      )
      await refused(
        await bind({
          device: marko,
          handle: 'marko_d',
          identity: sofiiaIdentity,
          identitySignature: theirs,
          nonce: theirNonce,
        }),
        400,
        'inbox_not_yours',
        'a signature lifted from another binding',
      )
      assert.equal(await isBound(marko, 'marko_d', sofiiaIdentity.inboxId), false)
      assert.equal(await isBound(marko, 'marko_d', identity.inboxId), false)
    })

    it('takes no signature made for another purpose', async () => {
      const dmytro = await account('dmytro_h')
      const identity = newIdentity()
      const nonce = await challenge()
      const bindText = SIGNED_MESSAGE.inboxBind('dmytro_h', identity.inboxId, nonce)
      for (const deviceText of [
        SIGNED_MESSAGE.inboxCheck('dmytro_h', identity.inboxId, nonce),
        SIGNED_MESSAGE.nameClaim('dmytro_h', nonce),
        SIGNED_MESSAGE.messagingToken(nonce),
      ]) {
        await refused(
          await bind({ device: dmytro, handle: 'dmytro_h', identity, nonce, deviceText }),
          401,
          'invalid_signature',
          deviceText,
        )
      }
      const checkText = SIGNED_MESSAGE.inboxCheck('dmytro_h', identity.inboxId, nonce)
      await refused(
        await bind({ device: dmytro, handle: 'dmytro_h', identity, nonce, identityText: checkText }),
        400,
        'inbox_not_yours',
        'an identity signature for a check',
      )
      // A signed check is no binding either, and a signed binding no check.
      await refused(
        await check(dmytro, 'dmytro_h', identity.inboxId, { nonce, text: bindText }),
        401,
        'invalid_signature',
      )
      assert.equal(
        (await bind({ device: dmytro, handle: 'dmytro_h', identity, nonce })).status,
        200,
        'the challenge was not spent by the refusals',
      )
    })
  })

  describe('(c) the check needs an account, is counted per account, and keeps the inbox out of paths and logs', () => {
    it('answers yes or no to an account with a @name or a service key, the same no for a name that does not exist', async () => {
      const yulia = await account('yulia_b')
      const reader = await account('reader_one')
      const identity = newIdentity()
      assert.equal((await bind({ device: yulia, handle: 'yulia_b', identity })).status, 200)
      assert.equal(await isBound(reader, 'yulia_b', identity.inboxId), true)
      assert.equal(await isBound(reader, 'yulia_b', newIdentity().inboxId), false)
      assert.equal(await isBound(reader, 'nobody_here', identity.inboxId), false)
      assert.equal(await isBound(service, 'yulia_b', identity.inboxId), true, 'a service key without a name')
      // The name as a person types it: the proof is over Edge's own spelling, and so is the answer.
      const nonce = await challenge()
      const typed = await post(`${base}/names/inbox`, {
        handle: '@Yulia_B',
        inboxId: identity.inboxId,
        nonce,
        publicKey: reader.hex,
        signature: signWith(reader, SIGNED_MESSAGE.inboxCheck('yulia_b', identity.inboxId, nonce)).toString('hex'),
      })
      assert.deepEqual(await json(typed), { handle: 'yulia_b', bound: true })
    })

    it('refuses a key without a @name, a request without a proof and a proof for another question', async () => {
      const yulia = newIdentity()
      const stranger = newKeys()
      await refused(await check(stranger, 'yulia_b', yulia.inboxId), 403, 'no_name')
      await refused(
        await post(`${base}/names/inbox`, { handle: 'yulia_b', inboxId: yulia.inboxId }),
        400,
        'invalid_nonce',
      )
      const reader = await account('reader_two')
      const nonce = await challenge()
      const otherInbox = newIdentity().inboxId
      await refused(
        await check(reader, 'yulia_b', yulia.inboxId, {
          nonce,
          text: SIGNED_MESSAGE.inboxCheck('yulia_b', otherInbox, nonce),
        }),
        401,
        'invalid_signature',
        'signed for another inbox',
      )
      await refused(
        await check(reader, 'yulia_b', yulia.inboxId, {
          nonce,
          text: SIGNED_MESSAGE.inboxCheck('anna_k', yulia.inboxId, nonce),
        }),
        401,
        'invalid_signature',
        'signed for another name',
      )
      await refused(await check(reader, 'yulia_b', 'not-an-inbox'), 400, 'invalid_inbox')
      await refused(await check(reader, 'x', yulia.inboxId), 400, 'invalid_handle')
    })

    it(`answers ${INBOX_CHECKS_PER_MINUTE} checks a minute and ${INBOX_CHECKS_PER_DAY} a day per account, then 429`, async () => {
      const busy = await account('busy_reader')
      const other = await account('calm_reader')
      const inbox = newIdentity().inboxId
      const nonce = await challenge()
      const ask = (asker: Keys) => check(asker, 'yulia_b', inbox, { nonce })
      for (let count = 0; count < INBOX_CHECKS_PER_MINUTE; count += 1)
        assert.equal((await ask(busy)).status, 200, String(count))
      const limited = await ask(busy)
      await refused(limited.clone(), 429, 'rate_limited')
      const wait = Number(limited.headers.get('retry-after'))
      assert.ok(wait >= 1 && wait <= 60, `retry-after ${wait}`)
      assert.equal((await ask(other)).status, 200, 'another account is counted apart')
      // A minute on, the account checks again, until its day is full.
      let answered = INBOX_CHECKS_PER_MINUTE
      while (answered < INBOX_CHECKS_PER_DAY) {
        clock += 60_000
        const fresh = await challenge()
        for (
          let count = 0;
          count < INBOX_CHECKS_PER_MINUTE && answered < INBOX_CHECKS_PER_DAY;
          count += 1, answered += 1
        ) {
          assert.equal((await check(busy, 'yulia_b', inbox, { nonce: fresh })).status, 200, String(answered))
        }
      }
      clock += 60_000
      const full = await check(busy, 'yulia_b', inbox)
      await refused(full.clone(), 429, 'rate_limited', 'the day is full')
      assert.ok(Number(full.headers.get('retry-after')) > 3600, 'until the day is over')
    })

    it('has no form with the name or the inbox in the path or the query', async () => {
      const inbox = newIdentity().inboxId
      // Request logs of the hosting provider keep the path and the query beside the caller's IP.
      assert.equal((await post(`${base}/names/yulia_b/inbox`, { inboxId: inbox })).status, 404)
      assert.equal((await fetch(`${base}/names/yulia_b/inbox?inboxId=${inbox}`)).status, 404)
      // GET /names/inbox is the name lookup of "inbox" itself: the query is never read as a check.
      assert.equal((await json(await fetch(`${base}/names/inbox?handle=yulia_b&inboxId=${inbox}`))).bound, undefined)
      assert.equal((await fetch(`${base}/names/yulia_b/inbox/${inbox}`)).status, 404)
      assert.equal((await fetch(`${base}/inbox/${inbox}`)).status, 404)
      assert.equal((await fetch(`${base}/inbox/bind`)).status, 405)
    })

    it('logs the route and the status only: no inbox, name, key, challenge or address', async () => {
      const from = lines.length
      const device = await account('quiet_one')
      const identity = newIdentity()
      const body = await bindBody({ device, handle: 'quiet_one', identity })
      assert.equal((await post(`${base}/inbox/bind`, body)).status, 200)
      assert.equal((await post(`${base}/inbox/bind`, body)).status, 409)
      assert.equal(await isBound(device, 'quiet_one', identity.inboxId), true)
      const logged = lines.slice(from).join('\n')
      for (const secret of [
        identity.inboxId,
        identity.address.slice(2),
        'quiet_one',
        device.hex,
        body.nonce,
        body.signature,
      ]) {
        assert.ok(!logged.includes(secret), `the log holds ${secret.slice(0, 12)}…`)
      }
      assert.match(logged, /POST \/inbox\/bind 200 \d+ms/)
      assert.match(logged, /POST \/names\/inbox 200 \d+ms/)
    })
  })

  describe('(d) one binding per @name, and only the name’s owner rebinds it', () => {
    it('replaces the inbox on a reinstall, keeps the time when the same inbox comes again, and never binds one inbox twice', async () => {
      const lesia = await account('lesia_u')
      const roman = await account('roman_t')
      const first = newIdentity()
      const reinstall = newIdentity()
      const one = await json(await bind({ device: lesia, handle: 'lesia_u', identity: first }))
      clock += 5_000
      const again = await json(await bind({ device: lesia, handle: 'lesia_u', identity: first }))
      assert.equal(again.boundAt, one.boundAt, 'the same inbox again changes nothing')
      clock += 5_000
      const two = await json(await bind({ device: lesia, handle: 'lesia_u', identity: reinstall }))
      assert.equal(two.inboxId, reinstall.inboxId)
      assert.notEqual(two.boundAt, one.boundAt)
      assert.equal(await isBound(roman, 'lesia_u', reinstall.inboxId), true)
      assert.equal(await isBound(roman, 'lesia_u', first.inboxId), false, 'one binding per name')

      // Whoever holds that inbox's key cannot bind it to a second name.
      await refused(await bind({ device: roman, handle: 'roman_t', identity: reinstall }), 409, 'inbox_taken')
      assert.equal(await isBound(roman, 'roman_t', reinstall.inboxId), false)
      // The old inbox, given up by its name, can go to another name.
      assert.equal((await bind({ device: roman, handle: 'roman_t', identity: first })).status, 200)
      assert.equal(await isBound(lesia, 'roman_t', first.inboxId), true)
      assert.equal(await isBound(lesia, 'lesia_u', reinstall.inboxId), true, 'and her binding stays')
    })

    it('lets no other key rebind a name, and no key without a name bind anything', async () => {
      const vira = await account('vira_n')
      const intruder = await account('intruder_x')
      const viraIdentity = newIdentity()
      const theirs = newIdentity()
      assert.equal((await bind({ device: vira, handle: 'vira_n', identity: viraIdentity })).status, 200)
      // The intruder signs everything as for @vira_n: Edge reads the name the intruder's key holds.
      await refused(await bind({ device: intruder, handle: 'vira_n', identity: theirs }), 401, 'invalid_signature')
      // A binding the intruder can make goes to the intruder's own name only.
      assert.equal((await bind({ device: intruder, handle: 'intruder_x', identity: theirs })).status, 200)
      assert.equal(await isBound(intruder, 'vira_n', viraIdentity.inboxId), true)
      assert.equal(await isBound(intruder, 'vira_n', theirs.inboxId), false)
      const nameless = newKeys()
      await refused(await bind({ device: nameless, handle: 'vira_n', identity: newIdentity() }), 403, 'no_name')
      await refused(
        await bind({ device: service, handle: 'vira_n', identity: newIdentity() }),
        403,
        'no_name',
        'a service key binds its own name only',
      )
    })
  })
})
