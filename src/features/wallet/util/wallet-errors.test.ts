import { describe, expect, it } from '@jest/globals'

import {
  isWalletClosedByPerson,
  isWalletOnOtherNetwork,
  walletConnectProblem,
} from '@/features/wallet/util/wallet-errors'

const refusedNetwork = Object.assign(new Error('chain not supported'), { code: -7 })
const unknown = new Error('Something else went wrong')

describe('isWalletOnOtherNetwork', () => {
  it('reads the wallet adapter answer for a network the wallet is not set to', () => {
    expect(isWalletOnOtherNetwork(refusedNetwork)).toBe(true)
    expect(isWalletOnOtherNetwork({ code: 'ERROR_CHAIN_NOT_SUPPORTED' })).toBe(true)
    expect(isWalletOnOtherNetwork({ message: 'Cluster not supported' })).toBe(true)
  })

  it('is not a closed wallet, and a closed wallet is not another network', () => {
    expect(isWalletClosedByPerson(refusedNetwork)).toBe(false)
    expect(isWalletOnOtherNetwork({ code: -1 })).toBe(false)
    expect(isWalletOnOtherNetwork({ code: 'ERROR_ASSOCIATION_CANCELLED' })).toBe(false)
    expect(isWalletOnOtherNetwork(unknown)).toBe(false)
  })
})

describe('walletConnectProblem', () => {
  const real = { canceled: false, practice: false, reason: '' }
  const practice = { canceled: false, practice: true, reason: '' }

  it('says the wallet is on another network in both money modes', () => {
    expect(walletConnectProblem(refusedNetwork, real)).toBe('otherNetwork')
    expect(walletConnectProblem(refusedNetwork, practice)).toBe('otherNetwork')
  })

  it('in Practice money asks to check the network when the wallet gives no reason', () => {
    expect(walletConnectProblem(unknown, practice)).toBe('checkNetwork')
    expect(walletConnectProblem(unknown, real)).toBe('failed')
  })

  it('keeps a closed wallet and a timeout as they were', () => {
    expect(walletConnectProblem(unknown, { ...practice, canceled: true })).toBe('closed')
    expect(walletConnectProblem(unknown, { ...practice, reason: 'Request timed out' })).toBe('timedOut')
    expect(walletConnectProblem(unknown, { ...real, reason: 'timeout' })).toBe('timedOut')
  })
})
