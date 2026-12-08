const { describe, expect, it } = require('@jest/globals')
const fs = require('fs')
const path = require('path')

const { bridgeRoot, SOURCE, WAIT_MS, withWait } = require('./with-wallet-wait')

const BRIDGE = path.join(bridgeRoot(process.cwd()), SOURCE)

describe('with-wallet-wait', () => {
  it('waits at least two minutes for the person in the wallet (A-06)', () => {
    expect(WAIT_MS).toBeGreaterThanOrEqual(120_000)
  })

  it('sets the bridge wait and leaves the connection wait alone', () => {
    const source = [
      'private const val ASSOCIATION_TIMEOUT_MS = 10000',
      'private const val CLIENT_TIMEOUT_MS = 90000',
    ].join('\n')

    expect(withWait(source)).toBe(
      ['private const val ASSOCIATION_TIMEOUT_MS = 10000', `private const val CLIENT_TIMEOUT_MS = ${WAIT_MS}`].join(
        '\n',
      ),
    )
    expect(withWait(withWait(source))).toBe(withWait(source))
  })

  it('stops the build when a new version of the bridge moved the line', () => {
    expect(() => withWait('private val clientTimeout = 90.seconds')).toThrow(/CLIENT_TIMEOUT_MS not found/)
  })

  it('finds the line in the installed bridge', () => {
    expect(() => withWait(fs.readFileSync(BRIDGE, 'utf8'))).not.toThrow()
  })
})
