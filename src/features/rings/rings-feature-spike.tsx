import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Input } from 'heroui-native/input'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'

import { type ActivityRow, type PracticeAccount, privateRings, type Registration } from '@/adapters/rings/private-rings'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { type ToolsActionStatus } from '@/features/tools/ui/tools-ui-action-card'
import { ToolsUiStatusAlert } from '@/features/tools/ui/tools-ui-status-alert'
import { formatError } from '@/features/wallet/util/format-error'

const LAMPORTS = 1_000_000_000
/** Below this the practice account asks the faucet for more. */
const LOW_BALANCE = 0.05 * LAMPORTS
const AIRDROP = 1 * LAMPORTS
/** Enough for the registration's rent and fee (about 0.0006 SOL). */
const JOIN_MIN = 0.002 * LAMPORTS
const REFRESH_MS = 5_000

function sol(lamports: number) {
  return `${(lamports / LAMPORTS).toFixed(4)} SOL`
}

function lamportsOf(text: string): number | null {
  const value = Number(text.replace(',', '.'))
  if (!Number.isFinite(value) || value <= 0) return null
  return Math.round(value * LAMPORTS)
}

function short(text: string) {
  return text.length > 12 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text
}

const KIND: Record<ActivityRow['kind'], string> = {
  Deposit: 'Moved into private balance',
  Received: 'Received, hidden amount',
  SelfTransfer: 'To yourself',
  Sent: 'Sent, hidden amount',
  Withdrawal: 'Moved out of private balance',
}

interface Sent {
  signature: string
  lamports: number
  to: string
  prepareMs: number
  submitMs: number
}

/**
 * Device check S-7: hidden amounts with practice money. The practice account is created on
 * this phone, gets devnet SOL and joins private rings by itself; a payment is proved on this
 * phone; a payment from another LUNKO user shows up here without any step.
 */
export function RingsFeatureSpike({ initialRecipient }: { initialRecipient?: string }) {
  const inBuild = privateRings.isInBuild()
  const [account, setAccount] = useState<PracticeAccount | null>(null)
  const [registration, setRegistration] = useState<Registration | null>(null)
  const [publicLamports, setPublicLamports] = useState<number | null>(null)
  const [privateLamports, setPrivateLamports] = useState<number | null>(null)
  const [activity, setActivity] = useState<ActivityRow[]>([])
  const [setup, setSetup] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [status, setStatus] = useState<ToolsActionStatus | null>(null)
  const [depositText, setDepositText] = useState('0.2')
  const [recipient, setRecipient] = useState(initialRecipient ?? '')
  const [amountText, setAmountText] = useState('0.05')
  const [sent, setSent] = useState<Sent | null>(null)
  const seen = useRef<Set<string> | null>(null)
  const refreshing = useRef(false)

  const note = useCallback((line: string) => {
    console.log(`[S-7] ${line}`)
    setSetup((current) => [...current, line])
  }, [])

  const refresh = useCallback(async () => {
    if (refreshing.current) return
    refreshing.current = true
    try {
      const [balances, history] = await Promise.all([privateRings.balances(), privateRings.activity()])
      setPublicLamports(balances.publicLamports)
      setPrivateLamports(balances.private.find((balance) => balance.mint === null)?.lamports ?? 0)
      setActivity(history.activity)
      const known = seen.current
      for (const row of history.activity) {
        if (known && !known.has(row.signature + row.kind) && row.kind === 'Received') {
          console.log(
            `[S-7] received ${sol(row.lamports)} hidden · ${row.signature} · seen ${new Date().toISOString()}`,
          )
        }
      }
      seen.current = new Set(history.activity.map((row) => row.signature + row.kind))
    } finally {
      refreshing.current = false
    }
  }, [])

  // Joins private rings by itself as soon as the account has practice SOL for the fee.
  const joinIfReady = useCallback(
    async (state: { registration: Registration; publicLamports: number }) => {
      setRegistration(state.registration)
      if (state.registration !== 'notRegistered' || state.publicLamports < JOIN_MIN) return
      note('joining private rings…')
      const joined = await privateRings.register()
      note(`joined private rings in ${joined.ms} ms · ${joined.signature ?? 'already'}`)
      setRegistration(joined.registration)
    },
    [note],
  )

  // Opening the screen is all a person does: the account sets itself up.
  useEffect(() => {
    if (!inBuild) return
    let cancelled = false
    void (async () => {
      setBusy('setup')
      try {
        const opened = await privateRings.openPractice()
        if (cancelled) return
        setAccount(opened)
        setRegistration(opened.registration)
        note(`practice account ${opened.owner}${opened.created ? ' (new key)' : ''} · opened in ${opened.openMs} ms`)
        let state = await privateRings.status()
        setPublicLamports(state.publicLamports)
        if (state.publicLamports < LOW_BALANCE) {
          note('asking the devnet faucet for practice SOL…')
          try {
            const drop = await privateRings.airdrop(AIRDROP)
            note(`faucet: ${sol(drop.publicLamports)} in ${drop.ms} ms`)
            state = await privateRings.status()
          } catch (error) {
            note(`the faucet gave nothing (${formatError(error)}); waiting for practice SOL`)
          }
        }
        await joinIfReady(state)
        await refresh()
      } catch (error) {
        if (!cancelled) setStatus({ description: formatError(error), status: 'danger', title: 'Setup failed' })
      } finally {
        if (!cancelled) setBusy(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [inBuild, joinIfReady, note, refresh])

  // Incoming payments appear without a tap; an account still waiting for SOL joins once it has some.
  useEffect(() => {
    if (!account) return
    const timer = setInterval(() => {
      if (busy) return
      void (async () => {
        if (registration === 'notRegistered') await joinIfReady(await privateRings.status())
        await refresh()
      })().catch(() => undefined)
    }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [account, busy, joinIfReady, refresh, registration])

  async function run(task: string, action: () => Promise<void>) {
    if (busy) return
    setBusy(task)
    setStatus(null)
    try {
      await action()
    } catch (error) {
      setStatus({ description: formatError(error), status: 'danger', title: 'Failed' })
    } finally {
      setBusy(null)
    }
  }

  function deposit() {
    const lamports = lamportsOf(depositText)
    if (!lamports) return setStatus({ description: 'Enter an amount above zero.', status: 'danger', title: 'Amount' })
    return run('deposit', async () => {
      const done = await privateRings.deposit(lamports)
      note(
        `moved ${sol(lamports)} into the private balance · ${done.signature} · ${done.prepareMs} + ${done.submitMs} ms`,
      )
      await refresh()
    })
  }

  function send() {
    const lamports = lamportsOf(amountText)
    const to = recipient.trim()
    if (!lamports || !to)
      return setStatus({ description: 'Enter the recipient and an amount.', status: 'danger', title: 'Payment' })
    return run('send', async () => {
      const done = await privateRings.send(to, lamports)
      setSent({ lamports, prepareMs: done.prepareMs, signature: done.signature, submitMs: done.submitMs, to })
      note(
        `sent ${sol(lamports)} hidden to ${to} · ${done.signature} · proved and built in ${done.prepareMs} ms, ` +
          `confirmed in ${done.submitMs} ms · sent ${new Date().toISOString()}`,
      )
      await refresh()
    })
  }

  if (!inBuild) {
    return (
      <ShellUiPage>
        <ToolsUiStatusAlert
          description="This build of the app has no private-rings wallet. Install the latest development build."
          status="danger"
          title="Hidden amounts are not available"
        />
      </ShellUiPage>
    )
  }

  return (
    <ShellUiPage>
      {status ? <ToolsUiStatusAlert {...status} /> : null}
      <Card className="gap-3 p-4">
        <Card.Body className="gap-2">
          <Card.Title className="text-xl font-bold">Practice money</Card.Title>
          <Card.Description className="leading-relaxed">
            Devnet SOL with no real value. The key was created on this phone and stays in its secure storage.
          </Card.Description>
          <Text className="text-xs text-neutral-500 dark:text-neutral-400">Your practice address</Text>
          <Text className="text-sm font-semibold text-neutral-900 dark:text-white" selectable>
            {account?.owner ?? 'Opening…'}
          </Text>
          <Text className="text-sm text-neutral-700 dark:text-neutral-300">
            Private rings: {registration === 'registered' ? 'joined' : (registration ?? '…')}
          </Text>
          <Text className="text-sm text-neutral-700 dark:text-neutral-300">
            Public: {publicLamports === null ? '…' : sol(publicLamports)} · Private:{' '}
            {privateLamports === null ? '…' : sol(privateLamports)}
          </Text>
          {busy === 'setup' ? <Text className="text-xs text-neutral-500">Setting up…</Text> : null}
        </Card.Body>
      </Card>

      <Card className="gap-3 p-4">
        <Card.Body className="gap-3">
          <Card.Title className="text-lg font-bold">Move into private balance</Card.Title>
          <Card.Description className="leading-relaxed">
            This step is public: Solana shows who moved how much. Payments from the private balance hide their amount.
          </Card.Description>
          <Input keyboardType="decimal-pad" onChangeText={setDepositText} placeholder="SOL" value={depositText} />
          <Button isDisabled={busy !== null || registration !== 'registered'} onPress={() => void deposit()}>
            {busy === 'deposit' ? 'Moving…' : 'Move into private balance'}
          </Button>
        </Card.Body>
      </Card>

      <Card className="gap-3 p-4">
        <Card.Body className="gap-3">
          <Card.Title className="text-lg font-bold">Send hidden</Card.Title>
          <Card.Description className="leading-relaxed">
            Amount and coin are hidden. Sender and recipient addresses are visible on Solana.
          </Card.Description>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setRecipient}
            placeholder="Recipient's practice address"
            value={recipient}
          />
          <Input keyboardType="decimal-pad" onChangeText={setAmountText} placeholder="SOL" value={amountText} />
          <Button isDisabled={busy !== null || !privateLamports} onPress={() => void send()}>
            {busy === 'send' ? 'Proving on this phone…' : 'Send hidden'}
          </Button>
          {sent ? (
            <View className="gap-1">
              <Text className="text-sm font-semibold text-neutral-900 dark:text-white">
                Sent {sol(sent.lamports)} to {short(sent.to)}
              </Text>
              <Text className="text-xs text-neutral-500 dark:text-neutral-400">
                Proved and built on this phone in {sent.prepareMs} ms · confirmed in {sent.submitMs} ms
              </Text>
              <Text className="text-xs text-neutral-500 dark:text-neutral-400" selectable>
                {sent.signature}
              </Text>
            </View>
          ) : null}
        </Card.Body>
      </Card>

      <Card className="gap-3 p-4">
        <Card.Body className="gap-2">
          <Card.Title className="text-lg font-bold">Activity</Card.Title>
          {activity.length === 0 ? (
            <Text className="text-sm text-neutral-500 dark:text-neutral-400">Nothing yet.</Text>
          ) : (
            activity.map((row) => (
              <View className="gap-0.5" key={`${row.signature}:${row.kind}:${row.slot}`}>
                <Text className="text-sm font-semibold text-neutral-900 dark:text-white">
                  {KIND[row.kind]} · {sol(row.lamports)}
                </Text>
                <Text className="text-xs text-neutral-500 dark:text-neutral-400">
                  {row.blockTime ? new Date(row.blockTime * 1000).toLocaleTimeString() : `slot ${row.slot}`} ·{' '}
                  {short(row.signature)}
                </Text>
              </View>
            ))
          )}
        </Card.Body>
      </Card>

      {setup.length > 0 ? (
        <Card className="gap-2 p-4">
          <Card.Body className="gap-1">
            <Card.Title className="text-base font-bold">Log</Card.Title>
            {setup.map((line, index) => (
              <Text className="text-xs text-neutral-500 dark:text-neutral-400" key={index} selectable>
                {line}
              </Text>
            ))}
          </Card.Body>
        </Card>
      ) : null}
    </ShellUiPage>
  )
}
