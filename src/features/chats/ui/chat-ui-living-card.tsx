import Ionicons from '@expo/vector-icons/Ionicons'
import { Button } from 'heroui-native/button'
import { useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import { useTokenCard, type TokenCardData } from '@/features/market/data-access/token-card'
import {
  CARD_STATE_TEXT,
  cardState,
  type CardState,
  explainCard,
  formatPercent,
  formatUsd,
  riskSignals,
  type SignalLevel,
} from '@/features/market/util/risk-signals'
import { ShellUiInfo } from '@/features/shell/ui/shell-ui-info'

// Living Colors of a card: the colour always comes with an icon and words (P-07, A-11).
const STATE_LOOK: Record<
  CardState,
  { icon: keyof typeof Ionicons.glyphMap; color: string; box: string; text: string }
> = {
  calm: {
    box: 'bg-emerald-50 dark:bg-emerald-950',
    color: '#047857',
    icon: 'leaf-outline',
    text: 'text-emerald-800 dark:text-emerald-200',
  },
  caution: {
    box: 'bg-amber-50 dark:bg-amber-950',
    color: '#B45309',
    icon: 'alert-circle-outline',
    text: 'text-amber-800 dark:text-amber-200',
  },
  danger: {
    box: 'bg-red-50 dark:bg-red-950',
    color: '#B91C1C',
    icon: 'warning-outline',
    text: 'text-red-800 dark:text-red-200',
  },
}

const LEVEL_LOOK: Record<SignalLevel, { icon: keyof typeof Ionicons.glyphMap; color: string; word: string }> = {
  caution: { color: '#B45309', icon: 'alert-circle', word: 'Caution' },
  danger: { color: '#B91C1C', icon: 'warning', word: 'Danger' },
  ok: { color: '#047857', icon: 'checkmark-circle', word: 'OK' },
  unknown: { color: '#6B7280', icon: 'help-circle', word: 'No data' },
}

function clock(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', hour12: false, minute: '2-digit' })
}

/** In a chat the card sits on one side like a message; on the Lens screen it takes the full width. */
const WIDTH = { chat: 'w-[92%] self-start', screen: 'w-full' } as const

export function ChatUiLivingCard({ layout = 'chat', mint }: { layout?: keyof typeof WIDTH; mint: string }) {
  const query = useTokenCard(mint)
  const width = WIDTH[layout]

  if (query.isPending) {
    return (
      <View className={`${width} gap-2 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-700`}>
        <View className="flex-row items-center gap-2">
          <Ionicons color="#0EA5E9" name="sparkles-outline" size={16} />
          <Text className="text-sm text-sky-700 dark:text-sky-300">Lunko is thinking… reading market data</Text>
        </View>
      </View>
    )
  }
  if (query.isError) {
    return (
      <View className={`${width} gap-2 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-700`}>
        <Text className="text-sm text-neutral-700 dark:text-neutral-300">Market data is not available right now.</Text>
        <Button size="sm" variant="outline" onPress={() => void query.refetch()}>
          Try again
        </Button>
      </View>
    )
  }
  return <LoadedCard card={query.data} width={width} />
}

function LoadedCard({ card, width }: { card: TokenCardData; width: string }) {
  const [details, setDetails] = useState(false)
  const signals = riskSignals(card)
  const state = cardState(signals)
  const look = STATE_LOOK[state]
  const [first, second] = explainCard(card, signals)
  const change = card.change24hPercent

  return (
    <View
      className={`${width} gap-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-700 dark:bg-neutral-900`}
    >
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1">
          <Text className="text-lg font-bold text-neutral-900 dark:text-white">{card.name}</Text>
          <Text className="text-xs text-neutral-500" numberOfLines={1}>
            {card.symbol && card.symbol.toLowerCase() !== card.name.toLowerCase() ? `${card.symbol} · ` : ''}Solana ·{' '}
            {card.mint.slice(0, 4)}…{card.mint.slice(-4)}
          </Text>
        </View>
        <View className="items-end">
          <Text className="text-base font-semibold text-neutral-900 dark:text-white">{formatUsd(card.priceUsd)}</Text>
          {change !== null ? (
            <Text className={change >= 0 ? 'text-xs text-emerald-700' : 'text-xs text-red-700'}>
              {change >= 0 ? '▲' : '▼'} {Math.abs(change).toFixed(2)}% 24h
            </Text>
          ) : null}
        </View>
      </View>

      <View className={`flex-row items-center gap-2 rounded-xl px-3 py-2 ${look.box}`}>
        <Ionicons color={look.color} name={look.icon} size={18} />
        <Text className={`flex-1 text-sm font-semibold ${look.text}`}>{CARD_STATE_TEXT[state]}</Text>
        {/* Terms such as GT Score or honeypot get their plain meaning one tap away (B-09). */}
        <ShellUiInfo
          accessibilityLabel="What the signals mean"
          body="Risk signals, not a verdict."
          rows={signals.map((signal) => ({ label: signal.label, value: signal.note }))}
          title="What the signals mean"
        />
      </View>

      <Text className="text-sm leading-5 text-neutral-800 dark:text-neutral-200">
        {first} {second}
      </Text>

      <View className="gap-1.5">
        {signals.map((signal) => {
          const level = LEVEL_LOOK[signal.level]
          return (
            <View className="flex-row items-center gap-2" key={signal.id}>
              <Ionicons accessibilityLabel={level.word} color={level.color} name={level.icon} size={16} />
              <Text className="flex-1 text-sm text-neutral-700 dark:text-neutral-300">{signal.label}</Text>
              <Text className="text-sm font-medium text-neutral-900 dark:text-white">{signal.value}</Text>
              {/* "No data" is already the value; the level word would only repeat it. */}
              <Text className="w-14 text-right text-xs" style={{ color: level.color }}>
                {signal.level === 'unknown' ? '' : level.word}
              </Text>
            </View>
          )
        })}
      </View>

      <Button size="sm" variant="outline" onPress={() => setDetails((value) => !value)}>
        {details ? 'Hide details' : 'Details'}
      </Button>
      {details ? <CardDetails card={card} /> : null}

      <View className="gap-1 border-t border-neutral-200 pt-2 dark:border-neutral-700">
        <Text className="text-xs text-neutral-600 dark:text-neutral-400">
          As of {clock(card.asOf)} · Risk signals, not a verdict
        </Text>
        {card.attribution.map((line) => (
          <Pressable accessibilityRole="link" key={line.url} onPress={() => void Linking.openURL(line.url)}>
            <Text className="text-xs text-sky-700 underline dark:text-sky-300">{line.text}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  )
}

function Bar({ label, value }: { label: string; value: number | null }) {
  return (
    <View className="gap-0.5">
      <View className="flex-row justify-between">
        <Text className="text-xs text-neutral-600 dark:text-neutral-400">{label}</Text>
        <Text className="text-xs font-medium text-neutral-900 dark:text-white">{formatPercent(value)}</Text>
      </View>
      <View className="h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700">
        <View
          className="h-1.5 rounded-full bg-sky-600"
          style={{ width: `${Math.min(100, Math.max(0, value ?? 0))}%` }}
        />
      </View>
    </View>
  )
}

function CardDetails({ card }: { card: TokenCardData }) {
  return (
    <View className="gap-3">
      <View className="gap-1.5">
        <Text className="text-sm font-semibold text-neutral-900 dark:text-white">
          Holders · {card.holders.count === null ? 'No data' : card.holders.count.toLocaleString('en-US')}
        </Text>
        <Bar label="Top 10" value={card.holders.top10} />
        <Bar label="Holders 11–20" value={card.holders.top11to20} />
        <Bar label="Holders 21–40" value={card.holders.top21to40} />
        <Bar label="Everyone else" value={card.holders.rest} />
      </View>
      <View className="gap-1.5">
        <Text className="text-sm font-semibold text-neutral-900 dark:text-white">
          Liquidity · {formatUsd(card.liquidityUsd)} · 24h volume {formatUsd(card.volume24hUsd)}
        </Text>
        {card.pools.length === 0 ? (
          <Text className="text-xs text-neutral-500">No data</Text>
        ) : (
          card.pools.map((pool) => (
            <View className="gap-0.5" key={`${pool.name}:${pool.dex ?? ''}`}>
              <Text className="text-xs font-medium text-neutral-900 dark:text-white">
                {pool.name}
                {pool.dex ? ` · ${pool.dex}` : ''}
              </Text>
              <Text className="text-xs text-neutral-600 dark:text-neutral-400">
                Liquidity {formatUsd(pool.liquidityUsd)} · 24h volume {formatUsd(pool.volume24hUsd)} · buys{' '}
                {pool.buys24h ?? 'No data'} · sells {pool.sells24h ?? 'No data'}
              </Text>
            </View>
          ))
        )}
      </View>
      <Text className="text-xs text-neutral-600 dark:text-neutral-400">
        Market cap {formatUsd(card.marketCapUsd)} · GT Score{' '}
        {card.gtScore === null ? 'No data' : Math.round(card.gtScore)}
      </Text>
    </View>
  )
}
