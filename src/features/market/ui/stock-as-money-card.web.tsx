import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { type SavedAssetCardItem, useSavedVault } from '@/features/saved/data-access/saved-store'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SaveAssetSheet } from '@/features/saved/ui/save-asset-sheet'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { space } from '@/ui/look'

// The computer's twin of the stock card (./stock-as-money-card.tsx). A computer holds no money key
// and has no chats until a phone links it, so buying, selling, sending and setting
// a price are not here, and neither are the chat and wallet modules they need. What works without
// them stays: saving the card to Saved, which lives on this computer, encrypted.

export function StockAsMoneyCard({
  image,
  mint,
  name,
  priceUsd,
  symbol,
}: {
  image: string | null
  mint: string
  name: string
  priceUsd: number | null
  symbol: string
}) {
  const copy = useCopy(SAVED_COPY)
  const vault = useSavedVault()
  const [open, setOpen] = useState(false)
  const existing =
    vault.items.find((item): item is SavedAssetCardItem => item.kind === 'asset' && item.mint === mint) ?? null

  return (
    <>
      <View style={styles.row}>
        <Button icon="bookmark-simple" kind="secondary" onPress={() => setOpen(true)}>
          {existing ? copy.actions.saved : copy.actions.saveCard}
        </Button>
      </View>
      <SaveAssetSheet
        assetKind="stock"
        existing={existing}
        image={image}
        mint={mint}
        name={name}
        onClose={() => setOpen(false)}
        open={open}
        priceUsd={priceUsd}
        symbol={symbol}
      />
    </>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space[3] },
})
