import { useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'
import { Platform, Pressable, StyleSheet, Switch, TextInput, View } from 'react-native'

import type { SpaceAccessPolicy, SpaceConversationKind } from '@/adapters/messaging/port'
import { useMobileWallet } from '@/adapters/wallet'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { createCommunitySpace } from '@/features/spaces/data-access/spaces-directory'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { SpaceTopBar } from '@/features/spaces/ui/space-pills'
import {
  isTokenizedStockPayMint,
  SPACE_PAY_ASSET_CODES,
  SPACE_PAY_ASSETS,
  spacePayAssetByMint,
  type SpacePayAssetCode,
} from '@/features/spaces/util/channel-pay'
import { cleanAmountInput } from '@/features/swap/util/swap-amount'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Segmented } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen, Well } from '@/ui/surface'
import { textStyle, Txt } from '@/ui/text'

// Screen 3.1: New Space Creator Flow (T-227, T-183, T-207; DECISIONS P-16, P-22, C-144; CLAIMS.md §2, §9).
// Creates a closed chat (`group`), `channel` (Seeker / paid Solana Pay / public / invite-only), or
// voice `room` (Seeker / invite-only / open public), supporting SKR · USDC · SOL · NVDAx pricing
// and the P-22 "Nothing leaves" screen protection switch.

export function NewSpaceScreen() {
  const params = useLocalSearchParams<{
    access?: string
    assetMint?: string
    assetSymbol?: string
    kind?: string
  }>()
  const copy = useCopy(SPACES_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const router = useRouter()
  const wallet = useMobileWallet()

  const initialPreset = params.assetMint ? spacePayAssetByMint(params.assetMint) : null
  const initialCustomStock =
    params.assetMint && !initialPreset && isTokenizedStockPayMint(params.assetMint)
      ? { mint: params.assetMint, symbol: params.assetSymbol || 'STOCK' }
      : null

  const [kind, setKind] = useState<SpaceConversationKind>(
    params.kind === 'group' || params.kind === 'room' || params.kind === 'channel' ? params.kind : 'channel',
  )
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [access, setAccess] = useState<SpaceAccessPolicy>(
    params.access === 'seeker_sgt_or_skr' ||
      params.access === 'invite_only' ||
      params.access === 'public' ||
      params.access === 'paid_solana_pay'
      ? params.access
      : 'paid_solana_pay',
  )
  const [assetCode, setAssetCode] = useState<SpacePayAssetCode>(
    initialPreset ? initialPreset.code : initialCustomStock ? 'NVDAx' : 'SKR',
  )
  const [customStock, setCustomStock] = useState<{ mint: string; symbol: string } | null>(initialCustomStock)
  const [priceText, setPriceText] = useState(
    initialPreset
      ? initialPreset.defaultHumanAmount
      : initialCustomStock
        ? '0.03'
        : SPACE_PAY_ASSETS.SKR.defaultHumanAmount,
  )
  const [nothingLeaves, setNothingLeaves] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function handleSelectKind(nextKind: SpaceConversationKind) {
    setKind(nextKind)
    if (nextKind === 'group' && access === 'public') {
      setAccess('seeker_sgt_or_skr')
      setNothingLeaves(true)
    } else if (nextKind === 'room' && access === 'paid_solana_pay') {
      setAccess('seeker_sgt_or_skr')
    }
  }

  function handleSelectAccess(nextAccess: SpaceAccessPolicy) {
    setAccess(nextAccess)
    if (nextAccess === 'public') {
      setNothingLeaves(false)
    }
  }

  function handleSelectAsset(code: SpacePayAssetCode) {
    setCustomStock(null)
    setAssetCode(code)
    setPriceText(SPACE_PAY_ASSETS[code].defaultHumanAmount)
  }

  const rules: { id: SpaceAccessPolicy; title: string; subtitle: string }[] =
    kind === 'group'
      ? [
          {
            id: 'seeker_sgt_or_skr',
            subtitle: copy.newSpace.ruleSeekerSubtitle,
            title: copy.newSpace.ruleSeekerTitle,
          },
          {
            id: 'invite_only',
            subtitle: copy.newSpace.ruleInviteSubtitle,
            title: copy.newSpace.ruleInviteTitle,
          },
        ]
      : kind === 'channel'
        ? [
            {
              id: 'seeker_sgt_or_skr',
              subtitle: copy.newSpace.ruleSeekerSubtitle,
              title: copy.newSpace.ruleSeekerTitle,
            },
            {
              id: 'paid_solana_pay',
              subtitle: copy.newSpace.rulePaidSubtitle,
              title: copy.newSpace.rulePaidTitle,
            },
            {
              id: 'public',
              subtitle: copy.newSpace.rulePublicChannelSubtitle,
              title: copy.newSpace.rulePublicChannelTitle,
            },
          ]
        : [
            {
              id: 'seeker_sgt_or_skr',
              subtitle: copy.newSpace.ruleSeekerSubtitle,
              title: copy.newSpace.ruleSeekerTitle,
            },
            {
              id: 'invite_only',
              subtitle: copy.newSpace.ruleInviteSubtitle,
              title: copy.newSpace.ruleInviteTitle,
            },
            {
              id: 'public',
              subtitle: copy.newSpace.ruleOpenRoomSubtitle,
              title: copy.newSpace.ruleOpenRoomTitle,
            },
          ]

  const kindLabel =
    kind === 'group' ? copy.newSpace.kindGroup : kind === 'channel' ? copy.newSpace.kindChannel : copy.newSpace.kindRoom

  const placeholder =
    kind === 'group'
      ? copy.newSpace.namePlaceholderGroup
      : kind === 'channel'
        ? copy.newSpace.namePlaceholderChannel
        : copy.newSpace.namePlaceholderRoom

  const ctaLabel =
    kind === 'group'
      ? copy.newSpace.createGroup
      : kind === 'channel'
        ? copy.newSpace.createChannel
        : copy.newSpace.createRoom

  const shieldInfoBody = Platform.OS === 'android' ? copy.nothingLeaves.androidBody : copy.nothingLeaves.otherOsBody

  async function handleCreate() {
    if (busy) return
    const cleanTitle = title.trim() || placeholder
    setBusy(true)
    setError(null)
    try {
      const created = await createCommunitySpace({
        access,
        creatorWallet: wallet.account?.address ?? null,
        description,
        kind,
        nothingLeaves: access === 'public' ? false : nothingLeaves,
        paidAssetCode: assetCode,
        paidCustomDecimals: customStock ? 8 : undefined,
        paidCustomMint: customStock?.mint ?? null,
        paidHumanAmount: priceText.trim() || SPACE_PAY_ASSETS[assetCode].defaultHumanAmount,
        paidPeriodDays: 30,
        title: cleanTitle,
      })
      router.replace({ params: { id: created.conversationId }, pathname: '/chats/space' })
    } catch {
      setError(copy.newSpace.nameRequired)
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={[styles.root, { backgroundColor: palette.canvas }]}>
      <SpaceTopBar backLabel={chatsCopy.back} onBack={() => router.back()} title={copy.newSpace.title} />
      <Screen scroll>
        <Segmented
          items={[
            { id: 'group' as const, label: copy.newSpace.kindGroup },
            { id: 'channel' as const, label: copy.newSpace.kindChannel },
            { id: 'room' as const, label: copy.newSpace.kindRoom },
          ]}
          onSelect={handleSelectKind}
          selected={kind}
        />

        <Card style={styles.fieldCard}>
          <Txt tone="secondary" variant="caption" weight={600}>
            {copy.newSpace.nameLabel(kindLabel)}
          </Txt>
          <TextInput
            accessibilityLabel={copy.newSpace.nameLabel(kindLabel)}
            onChangeText={setTitle}
            placeholder={placeholder}
            placeholderTextColor={palette.text3}
            selectionColor={palette.accent}
            style={[styles.input, textStyle('bodyStrong', 600), { color: palette.text }]}
            value={title}
          />
          <View style={[styles.divider, { backgroundColor: palette.border }]} />
          <Txt tone="secondary" variant="caption" weight={600}>
            {copy.newSpace.descriptionLabel}
          </Txt>
          <TextInput
            accessibilityLabel={copy.newSpace.descriptionLabel}
            multiline
            onChangeText={setDescription}
            placeholder={copy.newSpace.descriptionPlaceholder}
            placeholderTextColor={palette.text3}
            selectionColor={palette.accent}
            style={[styles.descInput, textStyle('subhead', 400), { color: palette.text }]}
            value={description}
          />
        </Card>

        <View style={styles.rulesSection}>
          <Txt tone="secondary" variant="footnote" weight={600}>
            {copy.newSpace.whoCanJoin}
          </Txt>
          {rules.map((rule) => {
            const selected = access === rule.id
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                key={rule.id}
                onPress={() => handleSelectAccess(rule.id)}
                style={[
                  styles.ruleCard,
                  {
                    backgroundColor: selected ? palette.accentTint : palette.surface,
                    borderColor: selected ? palette.accent : palette.border,
                  },
                ]}
              >
                <View style={styles.flex}>
                  <Txt variant="subhead" weight={700}>
                    {rule.title}
                  </Txt>
                  <Txt tone="secondary" variant="footnote">
                    {rule.subtitle}
                  </Txt>
                </View>
                {selected ? <Icon color={palette.accentText} name="check" size={18} /> : null}
              </Pressable>
            )
          })}
        </View>

        {access === 'public' ? (
          <View
            style={[
              styles.publicDisclosure,
              {
                backgroundColor: palette.mood.caution.tint,
                borderColor: alpha(palette.mood.caution.text, 0.3),
              },
            ]}
          >
            <Icon color={palette.mood.caution.text} filled name="globe" size={18} />
            <Txt color={palette.mood.caution.text} style={styles.flex} variant="footnote" weight={600}>
              {kind === 'room' ? copy.disclosures.openRoomPublic : copy.disclosures.openChannelPublic}
            </Txt>
          </View>
        ) : null}

        {access === 'paid_solana_pay' ? (
          <Card style={styles.paidConfigCard}>
            <View style={styles.priceHead}>
              <Txt tone="secondary" variant="footnote" weight={600}>
                {copy.newSpace.price30dLabel}
              </Txt>
              <View style={[styles.priceField, { backgroundColor: palette.sunken }]}>
                <TextInput
                  accessibilityLabel={copy.newSpace.price30dLabel}
                  inputMode="decimal"
                  keyboardType="decimal-pad"
                  onChangeText={(val) =>
                    setPriceText(cleanAmountInput(val, customStock ? 8 : SPACE_PAY_ASSETS[assetCode].decimals, lang))
                  }
                  placeholder="0"
                  placeholderTextColor={palette.text3}
                  selectionColor={palette.accent}
                  style={[styles.priceInput, textStyle('bodyStrong', 700), { color: palette.text }]}
                  value={priceText}
                />
                <Txt tone="secondary" variant="subhead" weight={700}>
                  {customStock ? customStock.symbol : assetCode}
                </Txt>
              </View>
            </View>

            <View style={styles.assetChipsRow}>
              {SPACE_PAY_ASSET_CODES.map((code) => {
                const active = !customStock && assetCode === code
                return (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    key={code}
                    onPress={() => handleSelectAsset(code)}
                    style={[
                      styles.assetChip,
                      {
                        backgroundColor: active ? palette.accentTint : palette.sunken,
                        borderColor: active ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Txt
                      color={active ? palette.accentText : palette.text}
                      variant="subhead"
                      weight={active ? 700 : 500}
                    >
                      {code}
                    </Txt>
                  </Pressable>
                )
              })}
              {initialCustomStock ? (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: Boolean(customStock) }}
                  onPress={() => {
                    setCustomStock(initialCustomStock)
                    setPriceText('0.03')
                  }}
                  style={[
                    styles.assetChip,
                    {
                      backgroundColor: customStock ? palette.accentTint : palette.sunken,
                      borderColor: customStock ? palette.accent : palette.border,
                    },
                  ]}
                >
                  <Txt
                    color={customStock ? palette.accentText : palette.text}
                    variant="subhead"
                    weight={customStock ? 700 : 500}
                  >
                    {initialCustomStock.symbol}
                  </Txt>
                </Pressable>
              ) : null}
            </View>

            {assetCode === 'NVDAx' || Boolean(customStock) ? (
              <Well style={styles.stockNotice}>
                <Icon color={palette.text2} name="info" size={15} />
                <Txt style={styles.flex} tone="secondary" variant="caption">
                  {copy.paidChannel.tokenizedStockClaim}
                </Txt>
              </Well>
            ) : null}
          </Card>
        ) : null}

        <Card style={styles.shieldRowCard}>
          <View style={styles.shieldRow}>
            <Icon color={palette.text2} name="shield-check" size={20} />
            <View style={styles.flex}>
              <Txt variant="subhead" weight={600}>
                {copy.newSpace.screenProtectionLabel}
              </Txt>
              <Txt tone="secondary" variant="caption">
                {access === 'public'
                  ? copy.nothingLeaves.unavailableForPublic
                  : nothingLeaves
                    ? copy.newSpace.enabled
                    : copy.newSpace.disabled}
              </Txt>
            </View>
            <InfoButton
              accessibilityLabel={copy.nothingLeaves.title}
              body={shieldInfoBody}
              size={18}
              title={copy.nothingLeaves.title}
            />
            <Switch
              accessibilityLabel={copy.newSpace.screenProtectionLabel}
              disabled={access === 'public'}
              onValueChange={setNothingLeaves}
              thumbColor={palette.surface}
              trackColor={{ false: palette.sunken, true: palette.accent }}
              value={access === 'public' ? false : nothingLeaves}
            />
          </View>
        </Card>

        {error ? (
          <Well>
            <Txt color={palette.danger} variant="footnote">
              {error}
            </Txt>
          </Well>
        ) : null}

        <Button loading={busy} onPress={() => void handleCreate()}>
          {ctaLabel}
        </Button>
      </Screen>
    </View>
  )
}

const styles = StyleSheet.create({
  assetChip: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1.5,
    justifyContent: 'center',
    minHeight: 42,
    paddingHorizontal: space[3] + 2,
    paddingVertical: 6,
  },
  assetChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
  },
  descInput: {
    minHeight: 48,
    paddingVertical: 4,
    textAlignVertical: 'top',
  },
  divider: { height: 1 },
  fieldCard: { gap: space[2] },
  flex: { flex: 1 },
  input: { minHeight: 42, paddingVertical: 4 },
  paidConfigCard: { gap: space[3] },
  priceField: {
    alignItems: 'center',
    borderRadius: radius.card,
    flexDirection: 'row',
    gap: space[2],
    minWidth: 132,
    paddingHorizontal: space[3],
    paddingVertical: 4,
  },
  priceHead: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[3],
    justifyContent: 'space-between',
  },
  priceInput: { minWidth: 56, paddingVertical: 4, textAlign: 'right' },
  publicDisclosure: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    padding: space[3],
  },
  root: { flex: 1 },
  ruleCard: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1.5,
    flexDirection: 'row',
    gap: space[3],
    minHeight: 58,
    paddingHorizontal: space[3],
    paddingVertical: space[2] + 2,
  },
  rulesSection: { gap: space[2] },
  shieldRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  shieldRowCard: { gap: space[2] },
  stockNotice: { alignItems: 'flex-start', flexDirection: 'row', gap: space[2] },
})
