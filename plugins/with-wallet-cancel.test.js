const { describe, expect, it } = require('@jest/globals')
const fs = require('fs')
const path = require('path')

const { OFF_MAIN, withCancelOffMain } = require('./with-wallet-cancel')
const { bridgeRoot, SOURCE } = require('./with-wallet-wait')

const BRIDGE = path.join(bridgeRoot(process.cwd()), SOURCE)

const CALLBACK = [
  '                associationResultCallback = { resultCode ->',
  '                    if (resultCode == Activity.RESULT_CANCELED) {',
  '                        Log.d(TAG, "Local association cancelled by user, ending session")',
  '                        promise.reject(',
  '                            "Session not established: Local association cancelled by user",',
  '                            LocalAssociationScenario.ConnectionFailedException(',
  '                                "Local association cancelled by user"',
  '                            )',
  '                        )',
  '                        localAssociation.close()',
  '                    }',
].join('\n')

describe('with-wallet-cancel', () => {
  it('closes the cancelled connection in the background, never on the main thread', () => {
    const next = withCancelOffMain(CALLBACK)
    expect(next).toContain(`                        ${OFF_MAIN}\n                    }`)
    expect(next).not.toMatch(/\n\s*localAssociation\.close\(\)\n/)
    expect(withCancelOffMain(next)).toBe(next)
  })

  it('leaves the other closes alone', () => {
    const endSession =
      'it.localAssociation\n    .close()\n    .get(ASSOCIATION_TIMEOUT_MS.toLong(), TimeUnit.MILLISECONDS)'
    const source = `${CALLBACK}\n${endSession}`
    expect(withCancelOffMain(source)).toContain(endSession)
  })

  it('stops the build when a new version of the bridge changed the lines', () => {
    expect(() => withCancelOffMain('scope.launch { association.cancel() }')).toThrow(/cancel close was not found/)
  })

  it('finds the lines in the installed bridge', () => {
    expect(() => withCancelOffMain(fs.readFileSync(BRIDGE, 'utf8'))).not.toThrow()
  })
})
