import { describe, expect, it } from '@jest/globals'
import { address, getBase64Encoder } from '@solana/kit'

import { sha256, text } from './bytes'
import fixture from './pq-vault-parity.fixture.json'
import * as S from './squads'
import * as V from './vector'
import { executePayout, payoutInstruction, requestPayout, systemTransfer, VECTOR_PROGRAM } from './vault-instructions'

// The port must encode exactly what the pq-vault client sent on devnet: the fixture holds that client's
// output on fixed inputs and two accounts of its two-member devnet run.

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16))
const ixOut = (i: V.Ix) => ({
  programAddress: i.programAddress,
  accounts: i.accounts.map((m) => [m.address, m.role]),
  data: hex(i.data),
})
const base64 = (s: string) => new Uint8Array(getBase64Encoder().encode(s))

const wallet = address(fixture.inputs.wallet)
const publicKey = fromHex(fixture.inputs.publicKey)
const lamports = BigInt(fixture.inputs.payoutLamports)

describe('practice vault port, against the pq-vault client', () => {
  it('derives the same addresses', async () => {
    expect(String(VECTOR_PROGRAM)).toBe(fixture.inputs.vectorProgram)
    const pq = await V.findVectorAccount(VECTOR_PROGRAM, publicKey)
    const settings = await S.settingsAddress(BigInt(fixture.inputs.settingsSeed))
    expect({
      pq,
      programConfig: await S.programConfigAddress(),
      settings,
      vault: await S.vaultAddress(settings),
      transaction: await S.transactionAddress(settings, 1n),
      proposal: await S.proposalAddress(settings, 1n),
    }).toEqual({
      pq: fixture.pq,
      programConfig: fixture.programConfig,
      settings: fixture.settings,
      vault: fixture.vault,
      transaction: fixture.transaction,
      proposal: fixture.proposal,
    })
  })

  it('encodes the same instructions', () => {
    const pq = address(fixture.pq)
    const settings = address(fixture.settings)
    const vault = address(fixture.vault)
    const transaction = address(fixture.transaction)
    const proposal = address(fixture.proposal)
    expect(V.initializeInstructions(VECTOR_PROGRAM, wallet, pq, publicKey).map(ixOut)).toEqual(fixture.initialize)
    expect(
      ixOut(
        S.createSmartAccount({
          programConfig: address(fixture.programConfig),
          treasury: wallet,
          creator: wallet,
          settings,
          threshold: 2,
          members: [
            { key: wallet, mask: S.Permission.All },
            { key: pq, mask: S.Permission.Vote },
          ],
          timeLock: 30,
        }),
      ),
    ).toEqual(fixture.createSmartAccount)
    expect(ixOut(payoutInstruction(vault, wallet, lamports))).toEqual(fixture.payout)
    expect(ixOut(systemTransfer(vault, wallet, lamports))).toEqual(fixture.payout)
    expect(hex(S.vaultMessage(vault, [payoutInstruction(vault, wallet, lamports)]))).toBe(fixture.vaultMessage)
    const [createTx, createProposal, approveWallet] = requestPayout({
      settings,
      vault,
      wallet,
      index: 1n,
      transaction,
      proposal,
      lamports,
    })
    expect(ixOut(createTx)).toEqual(fixture.createTransaction)
    expect(ixOut(createProposal)).toEqual(fixture.createProposal)
    expect(ixOut(approveWallet)).toEqual(fixture.approveWallet)
    expect(executePayout({ settings, proposal, transaction, vault, wallet, lamports }).map(ixOut)).toEqual([
      fixture.execute,
    ])
  })

  it('makes the same message for the phone to sign', async () => {
    const pq = address(fixture.pq)
    const pass = V.passthroughInstruction(VECTOR_PROGRAM, pq, [
      S.approveProposal({ settings: address(fixture.settings), signer: pq, proposal: address(fixture.proposal) }),
    ])
    expect(ixOut(pass)).toEqual(fixture.passthrough)
    const placeholder = V.advanceInstruction(VECTOR_PROGRAM, pq, V.placeholderSignature())
    const message = await V.advanceMessage([placeholder, pass], 0, wallet)
    expect(hex(message)).toBe(fixture.advanceMessage)
    const signed = await V.signedMessage(message, fromHex(fixture.inputs.nonce), pq)
    expect(signed).toHaveLength(39)
    expect(hex(signed)).toBe(fixture.signedMessage)
  })

  it('reads the devnet run’s vault and payout as that client did', () => {
    const settings = S.decodeSettings(base64(fixture.a1.settingsData))
    expect({
      ...settings,
      seed: undefined,
      transactionIndex: String(settings.transactionIndex),
      members: settings.members.map((m) => [m.key, m.mask]),
    }).toEqual({
      ...fixture.a1.decodedSettings,
      seed: undefined,
    })
    const proposal = S.decodeProposal(base64(fixture.a1.proposalData))
    expect({
      ...proposal,
      timestamp: String(proposal.timestamp),
      transactionIndex: String(proposal.transactionIndex),
      rejected: undefined,
    }).toEqual({
      ...fixture.a1.decodedProposal,
      rejected: undefined,
    })
  })

  it('keeps the Anchor discriminators right', async () => {
    const names: Record<keyof typeof S.DISCRIMINATOR, string> = {
      approveProposal: 'approve_proposal',
      createProposal: 'create_proposal',
      createSmartAccount: 'create_smart_account',
      createTransaction: 'create_transaction',
      executeTransaction: 'execute_transaction',
    }
    for (const [key, name] of Object.entries(names) as [keyof typeof S.DISCRIMINATOR, string][]) {
      expect(hex(S.DISCRIMINATOR[key])).toBe(hex((await sha256(text(`global:${name}`))).subarray(0, 8)))
    }
  })
})
