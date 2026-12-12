// SPL Token-2022 tokenized stock inspection (DECISIONS P-15 (10), C-125; T-206 (2)(3); CLAIMS §9):
// - Reads `scaledUiAmountConfig` (`multiplier`, `newMultiplier`, `newMultiplierEffectiveTimestamp`)
//   from `getAccountInfo(..., { encoding: 'jsonParsed' })` so the phone can compare today's on-chain
//   multiplier against the multiplier recorded at purchase/save time.
// - Never guesses whether a multiplier change came from a corporate payout reinvestment or a stock
//   split unless an explicit `issuerReason` is provided by the issuer/provider (`T-206 (2)`).
// - Checks Token-2022 transfer rules (`pausableConfig`, `defaultAccountState`, `transferHook`)
//   before offering a direct person-to-person transfer in chat (`T-206 (3)`).

const SYSTEM_ZERO_PUBKEY = '11111111111111111111111111111111'

export type StockTransferRule = 'ready' | 'paused' | 'restricted'

export interface ScaledUiAmountState {
  readonly multiplier: number
  readonly newMultiplier: number | null
  readonly newMultiplierEffectiveTimestampSec: number | null
}

export interface StockMintInspection {
  readonly decimals: number
  readonly scaledUiAmount: ScaledUiAmountState | null
  readonly effectiveMultiplier: number
  readonly transferRule: StockTransferRule
  readonly paused: boolean
  readonly defaultFrozen: boolean
  readonly activeTransferHookProgram: string | null
  /** Explicit reason provided by issuer metadata, or null (never guessed by LUNKO). */
  readonly issuerReason: string | null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** Computes the active SPL Token-2022 `scaledUiAmount` multiplier at `nowSec` (Unix timestamp in seconds). */
export function effectiveStockMultiplier(
  scaled: ScaledUiAmountState | null,
  nowSec: number = Math.floor(Date.now() / 1000),
): number {
  if (!scaled) return 1
  if (
    scaled.newMultiplier !== null &&
    scaled.newMultiplier > 0 &&
    scaled.newMultiplierEffectiveTimestampSec !== null &&
    nowSec >= scaled.newMultiplierEffectiveTimestampSec
  ) {
    return scaled.newMultiplier
  }
  return scaled.multiplier > 0 ? scaled.multiplier : 1
}

/**
 * Parses a Solana `getAccountInfo` `jsonParsed` mint value into Token-2022 multiplier & transfer rules.
 * Accepts either `{ value: { data: { parsed: { info } } } }` or `{ data: { parsed: { info } } }`.
 */
export function parseStockMintAccountInfo(
  rawResponse: unknown,
  nowSec: number = Math.floor(Date.now() / 1000),
): StockMintInspection | null {
  const root = asRecord(rawResponse)
  if (!root) return null
  const valueNode = asRecord(root.value) ?? root
  const dataNode = asRecord(valueNode.data)
  const parsedNode = asRecord(dataNode?.parsed)
  const infoNode = asRecord(parsedNode?.info)
  if (!infoNode) return null

  const decimals = finiteNumber(infoNode.decimals) ?? 8
  const extensions = Array.isArray(infoNode.extensions) ? infoNode.extensions : []

  let scaledUiAmount: ScaledUiAmountState | null = null
  let paused = false
  let defaultFrozen = false
  let activeTransferHookProgram: string | null = null

  for (const rawExt of extensions) {
    const ext = asRecord(rawExt)
    if (!ext || typeof ext.extension !== 'string') continue
    const state = asRecord(ext.state)
    if (!state) continue

    if (ext.extension === 'scaledUiAmountConfig') {
      const mult = finiteNumber(state.multiplier)
      const nextMult = finiteNumber(state.newMultiplier)
      const effectiveTs = finiteNumber(state.newMultiplierEffectiveTimestamp)
      if (mult !== null && mult > 0) {
        scaledUiAmount = {
          multiplier: mult,
          newMultiplier: nextMult !== null && nextMult > 0 ? nextMult : null,
          newMultiplierEffectiveTimestampSec: effectiveTs,
        }
      }
    } else if (ext.extension === 'pausableConfig') {
      if (state.paused === true) paused = true
    } else if (ext.extension === 'defaultAccountState') {
      if (state.state === 'frozen' || state.accountState === 'frozen') {
        defaultFrozen = true
      }
    } else if (ext.extension === 'transferHook') {
      const programId = typeof state.programId === 'string' ? state.programId.trim() : ''
      if (programId && programId !== SYSTEM_ZERO_PUBKEY) {
        activeTransferHookProgram = programId
      }
    }
  }

  const transferRule: StockTransferRule = paused
    ? 'paused'
    : defaultFrozen || activeTransferHookProgram !== null
      ? 'restricted'
      : 'ready'

  return {
    activeTransferHookProgram,
    decimals,
    defaultFrozen,
    effectiveMultiplier: effectiveStockMultiplier(scaledUiAmount, nowSec),
    issuerReason: null,
    paused,
    scaledUiAmount,
    transferRule,
  }
}

/**
 * Percentage change of a holder's effective token balance caused by an on-chain Token-2022
 * multiplier update since `savedMultiplier` was recorded on the phone (`T-206 (2)`).
 */
export function stockMultiplierDeltaPercent(
  savedMultiplier: number | null | undefined,
  currentMultiplier: number | null | undefined,
): number | null {
  if (
    savedMultiplier === null ||
    savedMultiplier === undefined ||
    currentMultiplier === null ||
    currentMultiplier === undefined ||
    !Number.isFinite(savedMultiplier) ||
    !Number.isFinite(currentMultiplier) ||
    savedMultiplier <= 0 ||
    currentMultiplier <= 0
  ) {
    return null
  }
  const delta = ((currentMultiplier - savedMultiplier) / savedMultiplier) * 100
  return Number.isFinite(delta) ? delta : null
}

/** Formats a Token-2022 multiplier cleanly to 4 decimal places (e.g. "1.0000" or "1,0245"). */
export function formatStockMultiplier(multiplier: number, decimalSeparator = '.'): string {
  if (!Number.isFinite(multiplier) || multiplier <= 0) return `1${decimalSeparator}0000`
  return multiplier.toFixed(4).replace('.', decimalSeparator)
}
