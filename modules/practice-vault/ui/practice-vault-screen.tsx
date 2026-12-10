import type { Address } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ClusterUiPracticeFix } from '@/features/cluster/ui/cluster-ui-practice-switch'
import { formatTokenAmount } from '@/features/pay/pay-copy'
import { useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

import * as PqSigner from '../signer'
import * as S from '../data-access/squads'
import { findVectorAccount } from '../data-access/vector'
import {
  type ChainState,
  estimateCharge,
  nextVaultPlace,
  readChain,
  sendWithWallet,
  type VaultTransaction,
} from '../data-access/vault-chain'
import { COMPUTE_UNITS, fromWallet, networkFee } from '../data-access/vault-fees'
import { problemOf, type VaultProblem, withNetworkHint } from '../data-access/vault-problem'
import {
  createVault,
  executePayout,
  pqApproval,
  requestPayout,
  systemTransfer,
  VAULT_DEPOSIT,
  VECTOR_PROGRAM,
  walletApproval,
} from '../data-access/vault-instructions'
import { LISTED_STEPS, roundOf, solString, type Step, stepOf } from '../data-access/vault-steps'
import { loadVaultRecord, saveVaultRecord, type VaultRecord } from '../data-access/vault-store'
import { PRACTICE_VAULT_COPY } from '../practice-vault-copy'
import { VaultHeader } from './practice-vault-header'
import { PracticeVaultReview, type ReviewFact } from './practice-vault-review'
import { PracticeVaultSteps } from './practice-vault-steps'

interface Pending {
  facts: ReviewFact[]
  note?: string
  run: () => Promise<void>
}

export function PracticeVaultScreen() {
  const copy = useCopy(PRACTICE_VAULT_COPY)
  const moneyCopy = useCopy(MONEY_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const wallet = useMobileWallet()
  const connection = useWalletConnect(wallet.connect)
  const { client, cluster } = useAppCluster()
  const [record, setRecord] = useState<VaultRecord | null>(() => loadVaultRecord())
  const [stage, setStage] = useState<string | null>(null)
  const [problem, setProblem] = useState<VaultProblem | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [now, setNow] = useState(() => Date.now() / 1000)
  const walletAddress = wallet.account?.address as Address | undefined
  const practice = cluster.id === 'solana:devnet'
  const otherWallet = Boolean(record && walletAddress && record.wallet !== walletAddress)

  // The vault's state lives on the chain; the screen reads it again after every step.
  const chainQuery = useQuery({
    enabled: Boolean(record) && practice,
    queryFn: () => readChain(client, record as VaultRecord),
    queryKey: ['practice-vault', record?.pqAccount, record?.settings],
    refetchInterval: 15_000,
  })
  const chain: ChainState | null = chainQuery.data ?? null
  const refresh = async () => {
    await chainQuery.refetch()
  }

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 1_000)
    return () => clearInterval(timer)
  }, [])

  const clusterNow = now + (chain?.clockOffset ?? 0)
  const step: Step = walletAddress ? stepOf(record, chain, clusterNow) : 'connect'
  const request = chain?.vault?.request ?? null
  const round = roundOf(step, request?.status ?? null)
  const sol = (lamports: bigint) => `${formatTokenAmount(solString(lamports), lang)} SOL`
  const requested =
    record?.requested && request && BigInt(record.requested.index) === request.index
      ? BigInt(record.requested.lamports)
      : null
  const waitLeft = request?.approvedAt
    ? Math.max(0, Math.ceil(Number(request.approvedAt) + (chain?.vault?.timeLock ?? 0) - clusterNow))
    : 0

  /** Runs one step: never twice at once, the chain read again after it whatever happened. */
  async function attempt(work: () => Promise<void>) {
    if (stage) return
    setProblem(null)
    try {
      await work()
    } catch (error) {
      setProblem(problemOf(error))
    } finally {
      setStage(null)
      await refresh()
    }
  }

  /** The review's lines. The fee is the one the transaction itself sets (vault-fees.ts), so it is exact. */
  function facts(what: string, extra: ReviewFact[], charge: bigint | null, units: number): ReviewFact[] {
    return [
      { label: copy.review.what, value: what },
      ...extra,
      {
        info: { title: copy.review.fromWallet, body: copy.review.fromWalletNote },
        label: copy.review.fromWallet,
        value: charge === null ? copy.review.walletShows : sol(charge),
      },
      { label: copy.review.networkFee, value: sol(networkFee(units)) },
      { label: copy.review.network, value: copy.review.networkValue },
    ]
  }

  async function review(built: VaultTransaction, what: string, extra: ReviewFact[], after?: () => void, note?: string) {
    if (!walletAddress) return
    const charge = fromWallet(await estimateCharge(client, walletAddress, built), networkFee(built.units))
    if (charge !== null && chain && chain.walletLamports < charge) throw new Error('insufficient practice money')
    setPending({
      facts: facts(what, extra, charge, built.units),
      note,
      run: async () => {
        setStage(copy.stage.signing)
        await sendWithWallet(client, walletAddress, wallet.getTransactionSigner, built)
        after?.()
      },
    })
  }

  async function ensureKey(owner: Address): Promise<VaultRecord> {
    if (record) return record
    if (!PqSigner.isAvailable()) throw new Error(copy.problem.noSigner)
    setStage(copy.stage.key)
    const key = await PqSigner.createKey().catch(async (error: unknown) => {
      // A key whose record is gone (the app's data was wiped) signs for no vault this phone knows: it makes way.
      if (!PqSigner.isKeyExistsError(error)) throw error
      await PqSigner.deleteKey()
      return PqSigner.createKey()
    })
    const pqAccount = await findVectorAccount(VECTOR_PROGRAM, PqSigner.publicKeyBytes(key))
    const made: VaultRecord = { key, pqAccount, v: 1, wallet: owner }
    saveVaultRecord(made)
    setRecord(made)
    return made
  }

  const actions: Record<Exclude<Step, 'connect' | 'wait'>, () => Promise<void>> = {
    create: async () => {
      if (!walletAddress) return
      const own = await ensureKey(walletAddress)
      const place = await nextVaultPlace(client)
      const keyAccount = await readChain(client, own)
      setStage(null)
      const instructions = createVault({
        needsKeyAccount: !keyAccount.keyAccountExists,
        pqAccount: own.pqAccount,
        publicKey: PqSigner.publicKeyBytes(own.key),
        wallet: walletAddress,
        ...place,
      })
      await review(
        { instructions, units: COMPUTE_UNITS.create, v1: true },
        copy.whatIs.create,
        [
          { label: copy.review.amount, value: sol(VAULT_DEPOSIT) },
          { label: copy.review.to, value: copy.review.toVault },
        ],
        () => {
          const next = { ...own, settings: place.settings, vault: place.vault }
          saveVaultRecord(next)
          setRecord(next)
        },
      )
    },
    deposit: async () => {
      if (!walletAddress || !record?.vault) return
      await review(
        {
          instructions: [systemTransfer(walletAddress, record.vault, VAULT_DEPOSIT)],
          units: COMPUTE_UNITS.deposit,
          v1: false,
        },
        copy.whatIs.deposit,
        [
          { label: copy.review.amount, value: sol(VAULT_DEPOSIT) },
          { label: copy.review.to, value: copy.review.toVault },
        ],
      )
    },
    request: async () => {
      if (!walletAddress || !record?.settings || !record.vault || !chain?.vault) return
      const index = chain.vault.transactionIndex + 1n
      const lamports = chain.vault.lamports
      const [transaction, proposal] = await Promise.all([
        S.transactionAddress(record.settings, index),
        S.proposalAddress(record.settings, index),
      ])
      const instructions = requestPayout({
        index,
        lamports,
        proposal,
        settings: record.settings,
        transaction,
        vault: record.vault,
        wallet: walletAddress,
      })
      await review(
        { instructions, units: COMPUTE_UNITS.request, v1: false },
        copy.whatIs.request,
        [
          { label: copy.review.amount, value: sol(lamports) },
          { label: copy.review.to, value: copy.review.toWallet },
        ],
        () => {
          const next = { ...record, requested: { index: String(index), lamports: String(lamports) } }
          saveVaultRecord(next)
          setRecord(next)
        },
      )
    },
    wallet: async () => {
      if (!walletAddress || !record?.settings || !request) return
      const proposal = await S.proposalAddress(record.settings, request.index)
      await review(
        {
          instructions: walletApproval(record.settings, walletAddress, proposal),
          units: COMPUTE_UNITS.wallet,
          v1: false,
        },
        copy.whatIs.wallet,
        [],
      )
    },
    key: async () => {
      if (!walletAddress || !record?.settings || !request || !chain?.keyNonce) return
      const settings = record.settings
      const nonce = chain.keyNonce
      const proposal = await S.proposalAddress(settings, request.index)
      // The phone's key signs only after the check: the review comes first, then the signature, then the wallet.
      setPending({
        // The key's approval makes no account: it takes only its fee from the wallet.
        facts: facts(
          copy.whatIs.key,
          requested === null ? [] : [{ label: copy.review.amount, value: sol(requested) }],
          networkFee(COMPUTE_UNITS.key),
          COMPUTE_UNITS.key,
        ),
        note: copy.review.keyNote,
        run: async () => {
          setStage(copy.stage.phoneSigns)
          const instructions = await pqApproval({
            nonce,
            pqAccount: record.pqAccount,
            proposal,
            settings,
            sign: PqSigner.sign,
            wallet: walletAddress,
          })
          setStage(copy.stage.signing)
          await sendWithWallet(client, walletAddress, wallet.getTransactionSigner, {
            instructions,
            units: COMPUTE_UNITS.key,
            v1: true,
          })
        },
      })
    },
    payout: async () => {
      if (!walletAddress || !record?.settings || !record.vault || !request) return
      const [transaction, proposal] = await Promise.all([
        S.transactionAddress(record.settings, request.index),
        S.proposalAddress(record.settings, request.index),
      ])
      const instructions = executePayout({
        lamports: requested ?? 0n,
        proposal,
        settings: record.settings,
        transaction,
        vault: record.vault,
        wallet: walletAddress,
      })
      await review({ instructions, units: COMPUTE_UNITS.payout, v1: false }, copy.whatIs.payout, [
        ...(requested === null ? [] : [{ label: copy.review.amount, value: sol(requested) }]),
        { label: copy.review.to, value: copy.review.toWallet },
      ])
    },
  }

  const label: Record<Step, string> = {
    connect: moneyCopy.connect,
    create: copy.action.create,
    deposit: copy.action.deposit,
    key: copy.action.confirmKey,
    payout: copy.action.payout,
    request: copy.action.request,
    wait: copy.waitFor(waitLeft),
    wallet: copy.action.confirmWallet,
  }
  const blocked = !practice || otherWallet || step === 'wait'
  const shownProblem = !practice
    ? copy.problem.network
    : otherWallet
      ? copy.problem.otherWallet
      : problem
        ? copy.problem[problem]
        : connection.problem
  // The wallet's refusal may be its other network: one tap says where to switch it (B-09, C-132).
  const networkHint = practice && !otherWallet && withNetworkHint(problem)

  function press() {
    if (step === 'connect') return void connection.connect()
    if (step === 'wait') return
    void attempt(actions[step])
  }

  return (
    <Screen header={<VaultHeader title={copy.title} />} onRefresh={() => void refresh()}>
      <Card level={2} style={styles.leadCard}>
        <View style={styles.lead}>
          <Txt style={styles.flex} variant="body">
            {copy.lead}
          </Txt>
          <InfoButton body={copy.aboutKey.join('\n\n')} title={copy.aboutKeyTitle} />
        </View>
        <Txt tone="secondary" variant="footnote">
          {copy.practiceOnly}
        </Txt>
      </Card>

      {chain?.vault ? (
        <Card level={1}>
          <Txt tone="secondary" variant="subhead">
            {copy.inVault}
          </Txt>
          <Txt tabular variant="amount">
            {sol(chain.vault.lamports)}
          </Txt>
        </Card>
      ) : null}

      <PracticeVaultSteps
        lines={LISTED_STEPS.map((s) => {
          const mark = round.marks[s]
          const icon: IconName = s === 'wait' ? 'timer' : s === 'key' ? 'key' : 'signature'
          const status = mark === 'done' ? copy.done : mark === 'now' ? copy.now : copy.later
          return { icon, id: s, mark, status, title: copy.steps[s] }
        })}
      />

      {round.paidOut ? (
        <Txt align="center" tone="secondary" variant="callout">
          {copy.paidOut}
        </Txt>
      ) : null}
      {stage ? (
        <Txt align="center" tone="secondary" variant="footnote">
          {stage}
        </Txt>
      ) : null}
      {shownProblem ? (
        <View style={styles.problem}>
          <Txt align="center" color={palette.danger} style={styles.shrink} variant="footnote">
            {shownProblem}
          </Txt>
          {networkHint ? <InfoButton body={copy.networkHint.body} title={copy.networkHint.title} /> : null}
        </View>
      ) : null}
      {/* On real money the vault cannot go on: the switch is one tap under its line (S-15). */}
      {practice ? null : <ClusterUiPracticeFix to="practice" />}

      {/* Connecting a wallet looks and reads as it does in Money; the steps that sign are money buttons. */}
      <Button
        disabled={blocked}
        icon={step === 'connect' ? 'wallet' : step === 'wait' ? 'timer' : undefined}
        kind={step === 'connect' ? 'primary' : 'money'}
        loading={step === 'connect' ? connection.connecting : Boolean(stage)}
        onPress={press}
      >
        {label[step]}
      </Button>

      <Card level={1} padded={false} style={styles.list}>
        <Row
          chevron
          leading={<Icon name="list-checks" size={22} />}
          onPress={() => router.push('/practice-vault/protected')}
          title={copy.protectedTitle}
        />
      </Card>

      <PracticeVaultReview
        facts={pending?.facts ?? []}
        note={pending?.note}
        onCancel={() => setPending(null)}
        onSign={() => {
          const run = pending?.run
          setPending(null)
          if (run) void attempt(run)
        }}
        open={pending !== null}
      />
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  lead: { alignItems: 'flex-start', flexDirection: 'row', gap: space[2] },
  leadCard: { gap: space[2] },
  list: { paddingHorizontal: space[4], paddingVertical: space[1] },
  problem: { alignItems: 'center', flexDirection: 'row', gap: space[2], justifyContent: 'center' },
  shrink: { flexShrink: 1 },
})
