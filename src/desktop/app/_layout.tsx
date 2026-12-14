import '../../global.css'
import '../desktop.css'

import { lazy, Suspense, useEffect, useState } from 'react'
import { Platform, StyleSheet, useColorScheme, View } from 'react-native'

import { prepareLocalStore } from '@/adapters/storage/local-store'
import { TOKENS } from '@/ui/tokens.generated'

// A developer's mistake, never a person's screen: LUNKO_DESKTOP or LUNKO_FLAVOR=desktop (perhaps in .env)
// turned the router root to the computer's routes for a phone build. Fail loudly instead of a half-working phone.
if (Platform.OS !== 'web') {
  throw new Error(
    "The computer's routes were bundled for a phone. Unset LUNKO_DESKTOP and LUNKO_FLAVOR (also in .env) and start Metro again.",
  )
}

// The computer's root. The screens read their stores the moment they load (the look, the currency,
// the language), so none of them loads before this computer's local store is open and decrypted:
// the shell arrives by a lazy import after that, and each place by its own.

const DesktopShell = lazy(() => import('@/desktop/shell'))

type StoreState = 'opening' | 'open' | 'failed'

export default function DesktopRoot() {
  const [store, setStore] = useState<StoreState>('opening')
  useEffect(() => {
    prepareLocalStore().then(
      () => setStore('open'),
      () => setStore('failed'),
    )
  }, [])

  if (store === 'opening') return <Canvas />
  return (
    <Suspense fallback={<Canvas />}>
      <DesktopShell storeFailed={store === 'failed'} />
    </Suspense>
  )
}

/** The bare canvas before the shell is there, in the colour the window was painted with. */
function Canvas() {
  const dark = useColorScheme() === 'dark'
  return (
    <View
      style={[styles.canvas, { backgroundColor: dark ? TOKENS.color.brand.twilightCanvas : TOKENS.color.brand.canvas }]}
    />
  )
}

const styles = StyleSheet.create({ canvas: { flex: 1 } })
