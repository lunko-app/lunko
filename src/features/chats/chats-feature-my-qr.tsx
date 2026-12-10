import { useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Share, StyleSheet, View } from 'react-native'

import { useAccount } from '@/features/account/data-access/account-store'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { myInviteCode } from '@/features/chats/data-access/chat-directory'
import { inviteUrl } from '@/features/chats/util/invite'
import { openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { radius, space } from '@/ui/look'
import { QrCode } from '@/ui/qr-code'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'
import { TOKENS } from '@/ui/tokens.generated'

// My QR code and invite link (SOCIAL «Як знайти людину без номера»): my @name, my messaging inbox
// and a code my phone made. A friend who scans it opens a chat with me at once; their phone checks
// the name with Lunko Edge before it shows it. The code holds the same web link as the invite sheet,
// so a phone camera without LUNKO opens our page and the way to install it.

const QR_SIZE = 248

type Loaded = { status: 'loading' } | { status: 'ready'; link: string } | { status: 'failed' }

export function ChatsFeatureMyQr() {
  const copy = useCopy(CHATS_COPY)
  const router = useRouter()
  const account = useAccount()
  const language = useUiLanguage()
  const handle = account.status === 'ready' ? account.profile.handle : null
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!handle) return
    let cancelled = false
    void Promise.all([openSharedMessaging(), myInviteCode()])
      .then(([session, code]) => {
        if (!cancelled)
          setLoaded({ link: inviteUrl({ code, handle, inboxId: session.inboxId }, language), status: 'ready' })
      })
      .catch((error: unknown) => {
        // The technical reason goes to the device log only (B-09).
        console.warn('[invite] my QR code not made:', formatError(error))
        if (!cancelled) setLoaded({ status: 'failed' })
      })
    return () => {
      cancelled = true
    }
  }, [attempt, handle, language])

  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" style={styles.title} variant="title2">
            {copy.myQr}
          </Txt>
          <InfoButton body={copy.qrInfo} title={copy.qrInfoTitle} />
        </View>
      }
    >
      <Card style={styles.card}>
        <View style={[styles.qrField, { backgroundColor: TOKENS.color.daylight.bg.surface }]}>
          {loaded.status === 'ready' && handle ? (
            <QrCode accessibilityLabel={copy.qrLabel(handle)} size={QR_SIZE} value={loaded.link} />
          ) : (
            <View style={styles.qrPlaceholder}>
              <Txt align="center" color={TOKENS.color.daylight.text.secondary} variant="subhead">
                {loaded.status === 'failed' ? copy.notOpened : copy.opening}
              </Txt>
            </View>
          )}
        </View>
        {handle ? (
          <Txt align="center" variant="title3">
            {`@${handle}`}
          </Txt>
        ) : null}
      </Card>
      {loaded.status === 'failed' ? (
        <Button
          icon="arrow-clockwise"
          kind="secondary"
          onPress={() => {
            setLoaded({ status: 'loading' })
            setAttempt((value) => value + 1)
          }}
        >
          {copy.tryAgain}
        </Button>
      ) : (
        <Button
          disabled={loaded.status !== 'ready'}
          icon="share-network"
          kind="secondary"
          onPress={() => {
            if (loaded.status === 'ready') void Share.share({ message: copy.shareText(loaded.link) })
          }}
        >
          {copy.shareLink}
        </Button>
      )}
      <View style={styles.scanRow}>
        <Button icon="scan" kind="ghost" onPress={() => router.push('/chats/scan')}>
          {copy.scanQr}
        </Button>
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  card: { alignItems: 'center', gap: space[3], paddingVertical: space[6] },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  qrField: { borderRadius: radius.md, overflow: 'hidden', padding: space[2] },
  qrPlaceholder: { alignItems: 'center', height: QR_SIZE, justifyContent: 'center', width: QR_SIZE },
  scanRow: { alignItems: 'center' },
  title: { flex: 1 },
})
