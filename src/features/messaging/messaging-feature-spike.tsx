import Ionicons from '@expo/vector-icons/Ionicons'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Input } from 'heroui-native/input'
import { useState } from 'react'
import { Share, Text, View } from 'react-native'

import { XMTP_TEST_BOT, XMTP_URL } from '@/core/config'
import { type ShownText, useMessagingSession } from '@/features/messaging/data-access/use-messaging-session'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { type ToolsActionStatus } from '@/features/tools/ui/tools-ui-action-card'
import { ToolsUiStatusAlert } from '@/features/tools/ui/tools-ui-status-alert'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { executeWalletSignMessage } from '@/features/wallet/util/execute-wallet-sign-message'
import { formatError } from '@/features/wallet/util/format-error'

const INBOX_ID = /^[0-9a-f]{64}$/

type PeerKind = 'bot' | 'phone'

/**
 * Device check: messages through our own server and a wallet signature in the same app.
 * Write to the demo bot or to another phone, then sign the latest message received.
 */
export function MessagingFeatureSpike() {
  const { connect, send, state, texts } = useMessagingSession()
  const [peerKind, setPeerKind] = useState<PeerKind>(XMTP_TEST_BOT ? 'bot' : 'phone')
  const [phonePeer, setPhonePeer] = useState('')
  const [draft, setDraft] = useState('Hello from LUNKO')
  const [sendStatus, setSendStatus] = useState<ToolsActionStatus | null>(null)
  const [isSending, setIsSending] = useState(false)
  const peer = peerKind === 'bot' && XMTP_TEST_BOT ? XMTP_TEST_BOT : phonePeer.trim().toLowerCase()
  const peerIsValid = INBOX_ID.test(peer)

  async function handleSend() {
    const text = draft.trim()
    if (!text || !peerIsValid || isSending) return
    setIsSending(true)
    setSendStatus(null)
    try {
      await send(peer, text)
      setDraft('')
    } catch (error) {
      setSendStatus({ description: formatError(error), status: 'danger', title: 'Message not sent' })
    } finally {
      setIsSending(false)
    }
  }

  return (
    <ShellUiPage>
      <Card className="gap-3 p-4">
        <Card.Body className="gap-3">
          <View className="gap-1">
            <Card.Title className="text-xl font-bold">Messaging server</Card.Title>
            <Card.Description className="leading-relaxed">
              Messages are encrypted on your device using the open MLS standard. Our server can&apos;t see the text of
              messages between people.
            </Card.Description>
            <Text className="text-xs text-neutral-500 dark:text-neutral-400">Server {XMTP_URL}</Text>
          </View>
          {state.status === 'connected' ? (
            <>
              <ToolsUiStatusAlert
                description={`Your inbox ${ellipsify(state.inboxId, 8)} · connected in ${state.connectedInMs} ms`}
                status="success"
                title="Connected"
              />
              <Button
                variant="outline"
                onPress={() => void Share.share({ message: state.inboxId }).catch(() => undefined)}
              >
                Share my inbox id
              </Button>
            </>
          ) : null}
          {state.status === 'failed' ? (
            <ToolsUiStatusAlert description={state.error} status="danger" title="Messaging failed" />
          ) : null}
          {state.status !== 'connected' ? (
            <Button
              isDisabled={state.status === 'connecting'}
              onPress={() => void connect(peerKind === 'bot' ? XMTP_TEST_BOT : undefined)}
            >
              {state.status === 'connecting' ? 'Connecting…' : 'Connect'}
            </Button>
          ) : null}
        </Card.Body>
      </Card>

      {state.status === 'connected' ? (
        <Card className="gap-3 p-4">
          <Card.Body className="gap-3">
            <View className="gap-1">
              <Card.Title className="text-xl font-bold">Conversation</Card.Title>
              <Card.Description className="leading-relaxed">
                {peerKind === 'bot'
                  ? 'Demo bot. This is a conversation with the LUNKO server. It answers every message with an echo.'
                  : 'Paste the inbox id of the other phone. Its messages appear here as they arrive.'}
              </Card.Description>
            </View>
            {XMTP_TEST_BOT ? (
              <View className="flex-row gap-2">
                <Button
                  className="flex-1"
                  size="sm"
                  variant={peerKind === 'bot' ? 'primary' : 'outline'}
                  onPress={() => setPeerKind('bot')}
                >
                  Demo bot
                </Button>
                <Button
                  className="flex-1"
                  size="sm"
                  variant={peerKind === 'phone' ? 'primary' : 'outline'}
                  onPress={() => setPeerKind('phone')}
                >
                  Another phone
                </Button>
              </View>
            ) : null}
            {peerKind === 'phone' ? (
              <Input autoCapitalize="none" onChangeText={setPhonePeer} placeholder="Inbox id" value={phonePeer} />
            ) : null}
            <MessagingUiTexts texts={texts} />
            <Input editable={!isSending} onChangeText={setDraft} placeholder="Message" value={draft} />
            {sendStatus ? <ToolsUiStatusAlert {...sendStatus} /> : null}
            <Button isDisabled={!draft.trim() || !peerIsValid || isSending} onPress={() => void handleSend()}>
              {isSending ? 'Sending…' : 'Send'}
            </Button>
          </Card.Body>
        </Card>
      ) : null}

      <MessagingFeatureSignLatest latest={texts.findLast((text) => !text.fromMe)} />
    </ShellUiPage>
  )
}

function MessagingUiTexts({ texts }: { texts: ShownText[] }) {
  if (texts.length === 0) {
    return <Text className="text-sm text-neutral-600 dark:text-neutral-300">No messages yet.</Text>
  }
  return (
    <View className="gap-2">
      {texts.map((text) => (
        <View
          className={
            text.fromMe
              ? 'max-w-[85%] self-end rounded-2xl bg-blue-600 px-3 py-2'
              : 'max-w-[85%] self-start rounded-2xl bg-neutral-100 px-3 py-2 dark:bg-neutral-800'
          }
          key={text.id}
        >
          <Text className={text.fromMe ? 'text-white' : 'text-neutral-900 dark:text-white'}>{text.text}</Text>
          <Text className={text.fromMe ? 'text-xs text-blue-100' : 'text-xs text-neutral-500 dark:text-neutral-400'}>
            {text.sentAt.toLocaleTimeString()}
            {text.roundTripMs !== undefined ? ` · round trip ${text.roundTripMs} ms` : ''}
            {text.deliveredInMs !== undefined ? ` · delivered in ${text.deliveredInMs} ms` : ''}
            {!text.fromMe ? ` · from ${ellipsify(text.senderInboxId, 4)}` : ''}
          </Text>
        </View>
      ))}
    </View>
  )
}

function MessagingFeatureSignLatest({ latest }: { latest: ShownText | undefined }) {
  const { account, connect, signMessages } = useMobileWallet()
  const { tintColor } = useTheme()
  const [status, setStatus] = useState<ToolsActionStatus | null>(null)
  const [isSigning, setIsSigning] = useState(false)

  async function handleSign() {
    if (!latest || isSigning) return
    setIsSigning(true)
    setStatus(null)
    try {
      // The wallet returns the message followed by its 64-byte signature; show the signature's end.
      const signed = await executeWalletSignMessage({ signMessages, text: latest.text })
      setStatus({
        description: `“${latest.text}” signed · signature ends …${signed.slice(-16)}`,
        status: 'success',
        title: 'Signed by the wallet',
      })
    } catch (error) {
      setStatus({ description: formatError(error), status: 'danger', title: 'Not signed' })
    } finally {
      setIsSigning(false)
    }
  }

  return (
    <Card className="gap-3 p-4">
      <Card.Body className="gap-3">
        <View className="flex-row items-center gap-2">
          <Ionicons color={tintColor} name="create-outline" size={22} />
          <Card.Title className="flex-1 text-xl font-bold">Sign with the wallet</Card.Title>
        </View>
        <Card.Description className="leading-relaxed">
          {account
            ? `Wallet ${ellipsify(account.address, 6)} signs the latest message you received.`
            : 'Connect a wallet to sign the latest message you received.'}
        </Card.Description>
        {status ? <ToolsUiStatusAlert {...status} /> : null}
        {account ? (
          <Button isDisabled={!latest || isSigning} variant="outline" onPress={() => void handleSign()}>
            {isSigning ? 'Waiting for the wallet…' : 'Sign the latest message'}
          </Button>
        ) : (
          <WalletUiConnectButton connect={connect}>Connect Wallet</WalletUiConnectButton>
        )}
      </Card.Body>
    </Card>
  )
}
