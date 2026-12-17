import { useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'

import { keyBehindFingerprint, protectAction } from '@/features/account/data-access/account-recovery'
import { linkScannedDevice } from '@/features/account/data-access/device-link'
import { REVOKE_WINDOW_MS } from '@/features/account/data-access/device-note'
import { EdgeBusyError, EdgeError, EdgeUnreachableError } from '@/features/account/data-access/edge-account'
import {
  type OwnDevice,
  type OwnDevicesView,
  readOwnDevices,
  revokeOwnDevice,
} from '@/features/account/data-access/own-devices'
import { DEVICES_COPY } from '@/features/account/devices-copy'
import { LINK_COPY } from '@/features/account/link-copy'
import { AccountUiEnterKey, AccountUiStatusLine } from '@/features/account/ui/account-ui-enter-key'
import { decodeLinkQr, LINK_DEVICE_NAMES, type LinkQr } from '@/features/account/util/link-qr'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { LensUiScanner } from '@/features/lens/ui/lens-ui-scanner'
import { formatError } from '@/features/wallet/util/format-error'
import { dayAndMonth } from '@/i18n/format'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Menu › Devices: where the account is open and each device's
// state; revoking one with the recovery key (from the fingerprint when the code is kept there, else typed); and
// connecting a new device by its QR, after the fingerprint or the PIN. The list looks again after W while anything
// is on its way, so «Revoking…» turns into «Revoked» by itself.

type View_ =
  | { name: 'loading' }
  | { name: 'stopped'; line: string }
  | { name: 'revoked' }
  | { name: 'list'; list: OwnDevicesView }
  | { name: 'enter'; device: OwnDevice; list: OwnDevicesView }
  | { name: 'scan'; list: OwnDevicesView }

type Line = { text: string; good?: boolean } | null

function lineOf(error: unknown, copy: { offline: string; later: string; failed: string }): string {
  if (error instanceof EdgeUnreachableError) return copy.offline
  return error instanceof EdgeBusyError ? copy.later : copy.failed
}

export function SettingsFeatureDevices() {
  const copy = useCopy(DEVICES_COPY)
  const linkCopy = useCopy(LINK_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const language = useUiLanguage()
  const palette = usePalette()
  const router = useRouter()
  const [view, setView] = useState<View_>({ name: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [chosen, setChosen] = useState<OwnDevice | null>(null)
  const [scanned, setScanned] = useState<LinkQr | null>(null)
  const [working, setWorking] = useState<'revoking' | 'connecting' | null>(null)
  const [line, setLine] = useState<Line>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    let live = true
    readOwnDevices()
      .then((list) => {
        if (!live) return
        // A scan or a typed code keeps its place; only the list under it is new.
        setView((current) =>
          current.name === 'scan' || current.name === 'enter' ? { ...current, list } : { list, name: 'list' },
        )
      })
      .catch((error: unknown) => {
        console.warn('[devices] list not read:', formatError(error))
        if (!live) return
        // Another device revoked this one with the recovery key: Edge no longer knows its key.
        if (error instanceof EdgeError && error.status === 401 && error.code === 'device_revoked')
          setView({ name: 'revoked' })
        else setView({ line: lineOf(error, { ...copy, failed: copy.loadFailed }), name: 'stopped' })
      })
    return () => {
      live = false
    }
    // The texts follow the language; a new attempt is what reads the list again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  // While a device is on its way (connecting, revoking), the list looks again after W.
  const moving =
    view.name === 'list' &&
    view.list.devices.some((device) => device.state === 'connecting' || device.state === 'revoking')
  useEffect(() => {
    if (!moving) return
    const timer = setTimeout(() => setAttempt((n) => n + 1), REVOKE_WINDOW_MS)
    return () => clearTimeout(timer)
  }, [moving, attempt])

  const reload = () => {
    setLine(null)
    setAttempt((n) => n + 1)
  }

  async function revokeWith(device: OwnDevice, key: Uint8Array, list: OwnDevicesView) {
    setView({ list, name: 'list' })
    setWorking('revoking')
    try {
      await revokeOwnDevice(device, key)
      setLine(null)
      setAttempt((n) => n + 1)
    } catch (error) {
      console.warn('[devices] not revoked:', formatError(error))
      setLine({ text: lineOf(error, copy) })
    } finally {
      setWorking(null)
    }
  }

  async function startRevoke(device: OwnDevice, list: OwnDevicesView) {
    setChosen(null)
    setLine(null)
    const opened = await keyBehindFingerprint(copy.fingerprintPrompt)
    if (opened === 'cancelled') return setLine({ text: copy.cancelled })
    if (opened === 'gone') return setView({ device, list, name: 'enter' })
    await revokeWith(device, opened, list)
  }

  async function startConnect(list: OwnDevicesView) {
    setLine(null)
    const passed = await protectAction(linkCopy.fingerprintPrompt)
    if (passed.status === 'cancelled') return setLine({ text: copy.cancelled })
    setView({ list, name: 'scan' })
  }

  function onScanned(data: string, list: OwnDevicesView) {
    setView({ list, name: 'list' })
    const qr = decodeLinkQr(data)
    if (qr === null) return setLine({ text: linkCopy.notLinkQr })
    if (qr === 'expired') return setLine({ text: linkCopy.expired })
    setScanned(qr)
  }

  async function connect(qr: LinkQr) {
    setScanned(null)
    setWorking('connecting')
    try {
      const result = await linkScannedDevice(qr, () => mounted.current)
      if (result === 'expired') setLine({ text: linkCopy.expired })
      else {
        setLine({ good: true, text: linkCopy.connected(LINK_DEVICE_NAMES[qr.type]) })
        setAttempt((n) => n + 1)
      }
    } catch (error) {
      console.warn('[devices] not connected:', formatError(error))
      setLine({ text: lineOf(error, linkCopy) })
    } finally {
      setWorking(null)
    }
  }

  const header = (
    <View style={styles.header}>
      <IconButton accessibilityLabel={chatsCopy.back} icon="caret-left" onPress={() => router.back()} />
      <Txt accessibilityRole="header" numberOfLines={1} style={styles.title} variant="title2">
        {copy.title}
      </Txt>
      <InfoButton body={copy.info} title={copy.infoTitle} />
    </View>
  )

  if (view.name === 'enter') {
    return (
      <Screen header={header}>
        <AccountUiEnterKey
          lead={copy.enterCodeLead}
          onCancel={() => setView({ list: view.list, name: 'list' })}
          onKey={(key) => void revokeWith(view.device, key, view.list)}
          purpose="revoke"
        />
      </Screen>
    )
  }

  if (view.name === 'scan') {
    return (
      <Screen header={header}>
        <LensUiScanner
          onClose={() => setView({ list: view.list, name: 'list' })}
          onScanned={(data) => onScanned(data, view.list)}
        />
      </Screen>
    )
  }

  if (view.name !== 'list') {
    return (
      <Screen header={header}>
        <Card style={styles.covered}>
          {view.name === 'revoked' ? (
            <AccountUiStatusLine color={palette.semantic.warning.fg} icon="warning-circle">
              {copy.revokedHere}
            </AccountUiStatusLine>
          ) : view.name === 'stopped' ? (
            <>
              <AccountUiStatusLine color={palette.semantic.warning.fg} icon="warning-circle">
                {view.line}
              </AccountUiStatusLine>
              <Button kind="secondary" onPress={reload} size="small">
                {copy.retry}
              </Button>
            </>
          ) : (
            <ActivityIndicator color={palette.text3} />
          )}
        </Card>
      </Screen>
    )
  }

  const { list } = view
  const subtitleOf = (device: OwnDevice) => {
    const state = copy.states[device.state]
    if (device.self) return device.name ? `${copy.thisPhone} · ${state}` : state
    return device.addedAt ? `${state} · ${copy.added(dayAndMonth(language, device.addedAt))}` : state
  }
  const withKey = list.status === 'ready' && list.recovery

  return (
    <Screen header={header}>
      <Card padded={false} style={styles.list}>
        {list.devices.map((device) => {
          const opens = withKey && !device.self && device.closable
          return (
            <Row
              chevron={opens}
              key={device.id}
              leading={
                <View style={[styles.rowIcon, { backgroundColor: palette.accentTint }]}>
                  <Icon color={palette.accentText} name="devices" size={20} />
                </View>
              }
              onPress={opens ? () => setChosen(device) : undefined}
              subtitle={subtitleOf(device)}
              subtitleLines={0}
              title={device.name || (device.self ? copy.thisPhone : copy.unnamed)}
              titleLines={2}
            />
          )
        })}
      </Card>
      {working ? (
        <View style={styles.working}>
          <ActivityIndicator color={palette.text3} />
          <Txt tone="secondary" variant="subhead">
            {working === 'revoking' ? copy.revoking : linkCopy.connecting}
          </Txt>
        </View>
      ) : null}
      {line ? (
        <AccountUiStatusLine
          color={line.good ? palette.semantic.success.fg : palette.semantic.warning.fg}
          icon={line.good ? 'check-circle' : 'warning-circle'}
        >
          {line.text}
        </AccountUiStatusLine>
      ) : null}
      {withKey ? (
        <Button disabled={working !== null} icon="qr-code" onPress={() => void startConnect(list)}>
          {linkCopy.connect}
        </Button>
      ) : null}
      {list.status === 'ready' && !list.recovery ? (
        <Card style={styles.needKey}>
          <View style={styles.needKeyTitle}>
            <Icon color={palette.accentText} name="key" size={24} />
            <Txt style={styles.title} variant="title3">
              {copy.needKeyTitle}
            </Txt>
          </View>
          <Txt tone="secondary">{copy.needKeyLead}</Txt>
          <Button icon="key" onPress={() => router.push('/settings/recovery-key')}>
            {copy.needKeyAction}
          </Button>
        </Card>
      ) : null}
      <Sheet onClose={() => setChosen(null)} open={chosen !== null} title={chosen ? chosen.name || copy.unnamed : ''}>
        {chosen ? (
          <View style={styles.sheet}>
            <Txt tone="secondary">{chosen.state === 'wiped' ? copy.wipedLead : copy.revokeLead}</Txt>
            <Button disabled={working !== null} kind="danger" onPress={() => void startRevoke(chosen, list)}>
              {chosen.state === 'wiped' ? copy.closeWithCode : copy.revoke}
            </Button>
            <Button kind="secondary" onPress={() => setChosen(null)}>
              {copy.close}
            </Button>
          </View>
        ) : null}
      </Sheet>
      <Sheet
        onClose={() => setScanned(null)}
        open={scanned !== null}
        title={scanned ? linkCopy.connectTitle(LINK_DEVICE_NAMES[scanned.type]) : ''}
      >
        {scanned ? (
          <View style={styles.sheet}>
            <Txt tone="secondary">{linkCopy.connectLead}</Txt>
            <Button onPress={() => void connect(scanned)}>{linkCopy.connectAction}</Button>
            <Button kind="secondary" onPress={() => setScanned(null)}>
              {linkCopy.cancel}
            </Button>
          </View>
        ) : null}
      </Sheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  covered: { alignItems: 'center', gap: space[3], justifyContent: 'center', minHeight: 160 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  list: { overflow: 'hidden' },
  needKey: { gap: space[3] },
  needKeyTitle: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  rowIcon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  sheet: { gap: space[3] },
  title: { flex: 1 },
  working: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
})
