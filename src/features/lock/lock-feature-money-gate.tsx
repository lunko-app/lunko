import { useStore } from '@nanostores/react'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, StyleSheet, View } from 'react-native'

import { useShieldedFocus } from '@/adapters/screen-shield'
import { endMoneySession, moneySessionOpen, requireUnlock } from '@/features/lock/data-access/lock-gate'
import { $lockState } from '@/features/lock/data-access/lock-session'
import { appLock } from '@/features/lock/data-access/lock-store'
import { LOCK_COPY } from '@/features/lock/lock-copy'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { space } from '@/ui/look'
import { Sheet } from '@/ui/sheet'
import { Txt } from '@/ui/text'

// Money's side of the lock. With the lock on, entering the tab asks for the PIN or the fingerprint; the visit
// lasts while the person stays (another tab or the background ends it), and a cancel goes back to Chats.
// Every Money screen is kept out of screenshots and recordings. With the lock off, the first visit offers it once.

export function LockFeatureMoneyGate() {
  const copy = useCopy(LOCK_COPY)
  const router = useRouter()
  const lock = useStore($lockState)
  const [offer, setOffer] = useState(false)
  const focused = useRef(false)
  useShieldedFocus('money')

  // Back from the background on Money: the visit ended there, so Money asks again (a trip to the wallet keeps it).
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !focused.current || !lock.on || moneySessionOpen()) return
      void requireUnlock('money').then((unlocked) => {
        if (!unlocked && focused.current) router.navigate('/chats')
      })
    })
    return () => subscription.remove()
  }, [lock.on, router])

  useFocusEffect(
    useCallback(() => {
      let left = false
      focused.current = true
      if (lock.on) {
        void requireUnlock('money').then((unlocked) => {
          if (!unlocked && !left) router.navigate('/chats')
        })
      } else {
        let offered = true
        try {
          offered = appLock().wasOffered()
        } catch {
          offered = true
        }
        if (!offered) setOffer(true)
      }
      return () => {
        left = true
        focused.current = false
        endMoneySession()
      }
    }, [lock.on, router]),
  )

  function answer(turnOn: boolean) {
    try {
      appLock().markOffered()
    } catch {
      // Not offered again in this run either way.
    }
    setOffer(false)
    if (turnOn) router.push('/settings/lock?start=create')
  }

  return (
    <Sheet onClose={() => answer(false)} open={offer} title={copy.offerTitle}>
      <Txt tone="secondary">{copy.offerLead}</Txt>
      <View style={styles.actions}>
        <Button icon="lock" onPress={() => answer(true)}>
          {copy.turnOn}
        </Button>
        <Button kind="ghost" onPress={() => answer(false)}>
          {copy.notNow}
        </Button>
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  actions: { gap: space[2] },
})
