import { router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { PayUiLine } from '@/features/pay/ui/pay-ui-parts'
import { readLinked } from '@/features/wallet/data-access/use-wallet-link'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The wallet address a person shares so the other side can send money (UX_FLOWS F-08 step 1).
// Edge answers only "is this address @name's", never "what is @name's address", so an address
// reaches a chat only on its owner's tap, with a line saying what the other side will see.

function NoteLine({ icon, text }: { icon: IconName; text: string }) {
  const palette = usePalette()
  return (
    <View style={styles.note}>
      <Icon color={palette.text3} name={icon} size={14} />
      <Txt align="center" tone="tertiary" variant="footnote">
        {text}
      </Txt>
    </View>
  )
}

/** "@name wants to send you money": share the address the phone linked to the account, or say how to link one. */
export function ChatUiWalletAsk({
  fromMe,
  onShare,
  peerName,
  shared,
}: {
  fromMe: boolean
  onShare: (address: string) => Promise<void>
  peerName: string
  /** This person already shared an address in the chat after the ask. */
  shared: boolean
}) {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // A wallet linked in Money while the chat waited shows up on the way back.
  const [linked, setLinked] = useState(readLinked)
  useFocusEffect(useCallback(() => setLinked(readLinked()), []))
  if (fromMe) return <NoteLine icon="paper-plane-tilt" text={copy.wallet.askedByMe} />

  async function share(address: string) {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      await onShare(address)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <Icon color={palette.accentText} name="wallet" size={20} />
        <Txt numberOfLines={2} style={styles.flex} variant="callout" weight={700}>
          {copy.wallet.askTitle(peerName)}
        </Txt>
      </View>
      <Txt tone="secondary" variant="subhead">
        {copy.wallet.askBody(peerName)}
      </Txt>
      {shared ? (
        <PayUiLine text={copy.wallet.shared} tone="calm" />
      ) : !linked ? (
        <>
          <PayUiLine text={copy.wallet.needsLink} tone="caution" />
          <Button icon="wallet" kind="secondary" onPress={() => router.navigate('/')}>
            {copy.wallet.openMoney}
          </Button>
        </>
      ) : (
        <>
          {failed ? <PayUiLine text={`${copy.notSent}. ${copy.checkConnection}`} tone="caution" /> : null}
          <Button icon="share-network" loading={busy} onPress={() => void share(linked.address)}>
            {copy.wallet.share}
          </Button>
        </>
      )}
    </Card>
  )
}

/** The address the other person shared: "Send money" opens the send sheet. Mine is one line. */
export function ChatUiWalletShared({
  address,
  fromMe,
  onSend,
  peerName,
}: {
  address: string
  fromMe: boolean
  onSend: (() => void) | undefined
  peerName: string
}) {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  if (fromMe) return <NoteLine icon="share-network" text={copy.wallet.sharedByMe(peerName)} />
  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <Icon color={palette.accentText} name="wallet" size={20} />
        <Txt numberOfLines={2} style={styles.flex} variant="callout" weight={700}>
          {copy.wallet.sharedTitle(peerName)}
        </Txt>
        {/* The address waits under (i), ready to check and copy (B-09). */}
        <InfoButton
          accessibilityLabel={copy.wallet.address}
          rows={[{ label: copy.wallet.address, value: address }]}
          title={copy.wallet.address}
        />
      </View>
      {onSend ? (
        <Button icon="currency-dollar" kind="money" onPress={onSend}>
          {copy.wallet.sendMoney}
        </Button>
      ) : null}
    </Card>
  )
}

const styles = StyleSheet.create({
  card: { alignSelf: 'flex-start', gap: space[3], width: '92%' },
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  note: { alignItems: 'center', alignSelf: 'center', flexDirection: 'row', gap: space[1], paddingVertical: space[1] },
})
