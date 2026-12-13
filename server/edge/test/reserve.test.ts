// The reserve of top names (src/reserve.ts): every list keeps the rules of a new name, a name lives in
// one group only (in every look-alike spelling), no ordinary first name is kept back, and each list is
// pinned by its count and digest, so that a list changes only on purpose. Over HTTP: a reserved name
// answers `reserved` with its group before the registry is asked, and nobody but our services takes it.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { handleRule, MemoryNameStore, skeleton, type HandleState } from '../src/names.ts'
import {
  lunkoInside,
  RESERVE_LISTS,
  reserveGroup,
  SERVICE_AFFIXES,
  SERVICE_COUNTRY_CODES,
  SERVICE_SUBSTRINGS,
  SERVICE_WORDS,
  type ReserveGroup,
} from '../src/reserve.ts'
import { fakeMainnet, MAINNET, newKeys, signWith, type Keys } from './fake-mainnet.ts'

/**
 * Each list as it stands: change a list, and this changes with it, on purpose. A digest is the
 * SHA-256 of the names joined by a line break, in file order.
 */
const PINNED: Record<ReserveGroup, { count: number; sha256: string }> = {
  service: { count: 34, sha256: 'bad26fb265d79e8767fcc822fd0e4bf7b181e2834b8fe0e520362513d23e9c50' },
  crypto_finance: { count: 433, sha256: '4bb29c3f9d3aaf359dd058875018b1d3c0785e015d64f1158e62e78101fd590a' },
  common_words: { count: 1974, sha256: '3dc5b71b034388c73d0fe8c13423b5b633ef74fd5ec57f67c97eeca5948d407a' },
  places: { count: 582, sha256: 'd205028a866e3869011a479d346ddf00cc073396c396b2bce0b4d4ff99be5a8a' },
  brands: { count: 476, sha256: '2caadae1d917e72a63ff87a3225442f901848d7f389bee22636b892c6990c7ca' },
}

/**
 * Words that people also take as a first name, kept in the reserve as words on purpose.
 * Every other first name is free, the 17 words that common-words.ts lets go included.
 */
const OWNER_KEPT = [
  'akash',
  'armani',
  'bristol',
  'chanel',
  'darwin',
  'dell',
  'dior',
  'dublin',
  'ford',
  'gucci',
  'hermes',
  'india',
  'izmail',
  'jupiter',
  'kenya',
  'lima',
  'memphis',
  'prada',
  'satoshi',
  'tesla',
  'valencia',
  'versace',
  'vienna',
]
const OWNER_RELEASED = [
  'bunny',
  'candy',
  'diamond',
  'king',
  'kitty',
  'lucky',
  'major',
  'melody',
  'mercy',
  'ocean',
  'prince',
  'princess',
  'rain',
  'river',
  'star',
  'storm',
  'sunny',
]

async function firstNames(): Promise<string[]> {
  const text = await readFile(new URL('./fixtures/first-names.txt', import.meta.url), 'utf8')
  // A checkout may turn the line ends into CRLF: a name with a trailing \r would pass every rule unseen.
  return text.split(/\r?\n/).filter((line) => line && !line.startsWith('#'))
}

/** "Is this name free?", asked as the app and the site ask it: the name in a JSON body, never in the path. */
const nameCheck = (base: string, handle: string) =>
  fetch(`${base}/names/check`, {
    body: JSON.stringify({ handle }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })

describe('the reserve of top names', () => {
  it('keeps each list as approved: its count and its digest', () => {
    for (const [group, names] of RESERVE_LISTS) {
      const sha256 = createHash('sha256').update(names.join('\n')).digest('hex')
      assert.deepEqual({ count: names.length, sha256 }, PINNED[group], group)
    }
  })

  it('lists only names that keep the rules of a new name, each once, sorted', () => {
    for (const [group, names] of RESERVE_LISTS) {
      for (const name of names) assert.equal(handleRule(name), null, `${group}: ${name}`)
      assert.deepEqual([...names].sort(), names, `${group} is sorted`)
      assert.equal(new Set(names).size, names.length, `${group} has no repeats`)
    }
  })

  it('puts a name in one group only, in every look-alike spelling', () => {
    const seen = new Map<string, string>()
    for (const [group, names] of RESERVE_LISTS) {
      for (const name of names) {
        const folded = skeleton(name)
        const first = seen.get(folded)
        assert.equal(first, undefined, `${group}: ${name} is already ${first}`)
        seen.set(folded, `${group}: ${name}`)
      }
    }
  })

  it('never keeps back an ordinary first name, but the words kept as words', async () => {
    const names = await firstNames()
    assert.ok(names.length > 800, 'the fixture holds hundreds of names')
    assert.ok(
      names.every((name) => /^[a-z]+$/.test(name)),
      'one bare name per line',
    )
    const kept = names.filter((name) => handleRule(name) === null && reserveGroup(name) !== null)
    assert.deepEqual(kept, OWNER_KEPT)
    for (const name of OWNER_RELEASED) {
      assert.ok(names.includes(name), `${name} is in the fixture`)
      assert.equal(reserveGroup(name), null, `${name} is free`)
    }
    assert.equal(OWNER_RELEASED.length, 17)
    for (const name of ['olena', 'taras', 'andriy', 'bohdan', 'mykola', 'oksana', 'john', 'maria', 'mohamed', 'yuki']) {
      assert.ok(names.includes(name), `${name} is in the fixture`)
    }
  })

  it('reserves every listed name in each look-alike spelling, in its own group', () => {
    const cases: [string, ReserveGroup][] = [
      ['bitcoin', 'crypto_finance'],
      ['b1tc0in', 'crypto_finance'],
      ['bitco_in', 'crypto_finance'],
      ['bltcoin', 'crypto_finance'],
      ['solana', 'service'],
      ['coffee', 'common_words'],
      ['c0ffee', 'common_words'],
      ['kyiv', 'places'],
      ['kharkiv', 'places'],
      ['ukraine', 'places'],
      ['tokyo', 'places'],
      ['google', 'brands'],
      ['g00gle', 'brands'],
      ['adm1n', 'service'],
    ]
    for (const [name, group] of cases) assert.equal(reserveGroup(name), group, name)
  })

  it('keeps service words back inside a name where they stand as a whole, and only there', () => {
    for (const name of [
      'lunko_fan',
      'adm1n_x',
      'officialbank',
      'my_support',
      'verified_olena',
      'no_reply_desk',
      'lunkoapp',
      'support_team',
      'admin2',
      '2admin',
      'lunk0',
      'l_u_n_k_o',
      'the_lunko',
      'realadmin',
      'lunkoofficial',
      'thelunkoapp',
      'noreply1',
    ]) {
      assert.equal(reserveGroup(name), 'service', name)
    }
    // A word that merely contains a service word is an ordinary name.
    for (const name of [
      'badminton',
      'badminton_kyiv',
      'anna_dmin',
      'olena_lunkova',
      'unofficial',
      'supporter',
      'supportive',
      'lunkov',
      'cybersecurity',
      'securityguard',
      'olena_k',
      'helpful_taras',
      'teamwork_ivan',
      'rooted_in',
    ]) {
      assert.equal(reserveGroup(name), null, name)
    }
    for (const word of SERVICE_SUBSTRINGS) assert.ok(word.length >= 5, `${word} is long enough to mean the service`)
    for (const affix of SERVICE_AFFIXES)
      assert.equal(handleRule(`lunko${affix}`), null, `lunko${affix} is a name to keep back`)
    assert.ok(SERVICE_WORDS.includes('mia_demo'))
  })

  it('keeps lunko back anywhere in a name but in a surname, and the service words in the plural and with what impersonates', () => {
    for (const name of [
      // lunko anywhere, in look-alike spelling
      'getlunko',
      'mylunko',
      'lunkoai',
      'lunkoua',
      'lunkoid',
      'lunkomoney',
      'lunkos',
      'lunko2app',
      'lunko_vip',
      'l_u_n_k_0',
      'lunk0_ua',
      'iunko',
      'lunkolunkov',
      'xlunkox',
      // plurals, affixes, country codes
      'admins',
      'moderators',
      'officials',
      'mysupport',
      'getadmin',
      'tryadmin',
      'adminai',
      'support_id',
      'officialua',
      'adminhq',
      'support_us',
      'ua_support',
      'adminua',
      'official_de',
      'supportapp',
    ]) {
      assert.equal(reserveGroup(name), 'service', name)
    }
    for (const name of [
      // surnames: lunko followed by v
      'olena_lunkova',
      'lunkov',
      'lunkovych',
      'lunkova_olena',
      'taras_lunkov',
      'lunkov_2',
      // words that merely contain a service word, plural or affix included
      'supporter',
      'supporters',
      'supportive',
      'insecurity',
      'officially',
      'officialdom',
      'administer',
      'administration',
      'moderately',
      'verifiedby',
      'badminton',
      'unofficial',
      'cybersecurity',
    ]) {
      assert.equal(reserveGroup(name), null, name)
    }
    assert.equal(lunkoInside('lunkov'), false)
    assert.equal(lunkoInside('lunkov_lunko'), true, 'a surname does not shield another lunko in the name')
    assert.equal(lunkoInside('lunkovlunko'), true)
    for (const code of SERVICE_COUNTRY_CODES) assert.match(code, /^[a-z]{2}$/, code)
    for (const word of ['er', 'ly', 'in', 'is', 'at']) {
      assert.ok(!SERVICE_COUNTRY_CODES.includes(word), `${word} ends or starts English words: not a code here`)
    }
    for (const affix of ['my', 'get', 'try', 'ai', 'id', 'app', 'hq']) assert.ok(SERVICE_AFFIXES.includes(affix), affix)
    for (const code of SERVICE_COUNTRY_CODES) assert.equal(reserveGroup(`admin_${code}`), 'service', `admin_${code}`)
  })
})

/** A registry that counts how often it is asked. */
class CountingNames extends MemoryNameStore {
  asked = 0
  override async state(handle: string): Promise<HandleState> {
    this.asked += 1
    return super.state(handle)
  }
}

describe('Lunko Edge · reserved names over HTTP', () => {
  async function start(env: Record<string, string> = {}) {
    const names = new CountingNames()
    const chain = fakeMainnet()
    const config = loadConfig({ RATE_LIMIT_PER_MINUTE: '100000', RPC_MAINNET_URL: MAINNET, RESERVATIONS: 'on', ...env })
    const app = createEdgeApp(config, { fetchImpl: chain.fetchImpl, log: () => undefined, names })
    const server = createServer((req, res) => void app.handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return {
      base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      names,
      chain,
      close: () => server.close(),
    }
  }
  const post = (url: string, body: unknown) =>
    fetch(url, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' })
  async function claim(base: string, device: Keys, handle: string) {
    const { nonce } = (await (await post(`${base}/auth/challenge`, {})).json()) as { nonce: string }
    return post(`${base}/names`, {
      handle,
      nonce,
      publicKey: device.hex,
      signature: signWith(device, SIGNED_MESSAGE.nameClaim(handle, nonce)).toString('hex'),
    })
  }

  it('answers reserved with its group before the registry is asked, and before mainnet', async () => {
    const edge = await start()
    try {
      for (const [, names] of RESERVE_LISTS) {
        const sample = [names[0], names[Math.floor(names.length / 2)], names[names.length - 1]] as string[]
        for (const name of sample) {
          const answer = await (await nameCheck(edge.base, name)).json()
          assert.deepEqual(
            answer,
            { handle: name, available: false, reason: 'reserved', group: reserveGroup(name) },
            name,
          )
        }
      }
      const alike = await (await nameCheck(edge.base, 'b1tc0in')).json()
      assert.deepEqual(alike, { handle: 'b1tc0in', available: false, reason: 'reserved', group: 'crypto_finance' })
      assert.equal(edge.names.asked, 0, 'the registry was never asked')
      assert.equal(edge.chain.calls(), 0, 'mainnet was never asked')
      // An ordinary name still goes to the registry.
      assert.deepEqual(await (await nameCheck(edge.base, 'olena_k')).json(), { handle: 'olena_k', available: true })
      assert.equal(edge.names.asked, 1)
    } finally {
      edge.close()
    }
  })

  it('refuses a reserved name to the app, and lets our own services claim theirs', async () => {
    const mia = newKeys()
    const edge = await start({ SERVICE_KEYS: mia.hex })
    try {
      for (const name of ['bitcoin', 'coffee', 'kyiv', 'google', 'g00gle', 'lunko_fan']) {
        const refused = await claim(edge.base, newKeys(), name)
        assert.equal(refused.status, 409, name)
        assert.equal(((await refused.json()) as { error: string }).error, 'reserved', name)
      }
      assert.equal((await claim(edge.base, mia, 'mia_demo')).status, 201)
      assert.equal((await claim(edge.base, mia, 'mia_demo')).status, 200, 'already_yours, reserve or not')
    } finally {
      edge.close()
    }
  })
})
