import { useTokenCard } from '@/features/market/data-access/token-card'
import { type FiatAmount, fiatFromUsd, useUsdRate } from '@/features/market/data-access/use-usd-rate'
import { useFiatEstimate } from '@/features/pay/data-access/use-fiat-estimate'
import type { PayCurrency } from '@/features/pay/util/pay-request'
import { NVDAX_MAINNET_MINT, type SpacePayAssetCode } from '@/features/spaces/util/channel-pay'
import { useCurrency } from '@/i18n/currency-store'

/**
 * Live fiat estimate (`≈`) for any channel subscription asset (`SKR`, `USDC`, `SOL`, `NVDAx`),
 * fetched through Lunko Edge with timestamp and provider attribution (`A-10`, `CLAIMS.md` §6).
 */
export function useSpaceFiatEstimate(assetCode: SpacePayAssetCode, humanAmount: string): FiatAmount | null {
  const isStock = assetCode === 'NVDAx'
  const payCurrency: PayCurrency = isStock ? 'USDC' : assetCode
  const coinEstimate = useFiatEstimate(payCurrency, isStock ? '1' : humanAmount)
  const fiatCurrency = useCurrency()
  const usdRate = useUsdRate(fiatCurrency, isStock)
  const stockCard = useTokenCard(NVDAX_MAINNET_MINT, isStock)

  if (!isStock) {
    return coinEstimate.data ?? null
  }
  const priceUsd = stockCard.data?.priceUsd ?? null
  const qty = Number(humanAmount)
  if (priceUsd === null || !Number.isFinite(qty) || !stockCard.data) return null
  return fiatFromUsd(
    priceUsd * qty,
    { asOf: stockCard.data.asOf, attribution: stockCard.data.attribution },
    usdRate,
    fiatCurrency,
  )
}
