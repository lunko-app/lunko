import { useState } from 'react'
import { Image, Platform, Pressable, Share, StyleSheet, TextInput, View } from 'react-native'

import { openPersonalLink } from '@/core/open-external'
import { useCoinPage } from '@/features/market/data-access/market-screen'
import { useTokenCard } from '@/features/market/data-access/token-card'
import { useUsdRate } from '@/features/market/data-access/use-usd-rate'
import { MarketUiLogo } from '@/features/market/ui/market-ui-parts'
import { changeTone } from '@/features/market/ui/market-ui-tones'
import { useOpenAsset } from '@/features/market/use-open-asset'
import { formatChange } from '@/features/market/util/format'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import {
  addSavedFolder,
  exportSavedAsMarkdown,
  filterSavedItems,
  pickAndSavePhoto,
  removeSavedItem,
  retrySavedLoad,
  type SavedAssetCardItem,
  savedAssetDeltaPercent,
  type SavedFolder,
  type SavedFolderFilter,
  type SavedItem,
  saveTextEntry,
  SavedUnavailable,
  useSavedVault,
} from '@/features/saved/data-access/saved-store'
import { useSavedPhoto } from '@/features/saved/data-access/use-saved-photo'
import { useSavedCopy } from '@/features/saved/use-saved-copy'
import { approxFiat } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'
import { useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { ChipRow } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Card, Well } from '@/ui/surface'
import { textStyle, Txt } from '@/ui/text'

// "Saved" workspace. Renders inside `/chats/saved` and inline when `deckView === 'saved'` in Chats.
// Notes, links, local photos re-encoded without their metadata, custom folders, instant search,
// Obsidian `.md` export, and Saved Living Cards showing % change since saved. When the vault does not
// open on this phone, the workspace shows one plain line instead and offers no way to write.

/**
 * On a computer Saved keeps no photos and has no share sheet yet, and it makes no claim about
 * encryption that has not been checked there: no photo or export button, no badge.
 */
const ON_PHONE = Platform.OS !== 'web'

export function SavedWorkspace() {
  const copy = useSavedCopy()
  const palette = usePalette()
  const vault = useSavedVault()

  const [filter, setFilter] = useState<SavedFolderFilter>('all')
  const [search, setSearch] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [retrying, setRetrying] = useState(false)
  /** The entry the person tapped Delete on: asked once, since it cannot be brought back. */
  const [askDelete, setAskDelete] = useState<string | null>(null)
  const [editingItem, setEditingItem] = useState<SavedItem | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editBody, setEditBody] = useState('')
  const [editFolderId, setEditFolderId] = useState<string | null>(null)
  const [folderSheetOpen, setFolderSheetOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [exportSheetOpen, setExportSheetOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const folderById = new Map<string, SavedFolder>(vault.folders.map((f) => [f.id, f]))
  const filtered = filterSavedItems(vault.items, filter, search)

  const chipItems: { id: SavedFolderFilter; label: string }[] = [
    { id: 'all', label: copy.filters.all },
    { id: 'inbox', label: copy.filters.inbox },
    { id: 'notes', label: copy.filters.notes },
    { id: 'assets', label: copy.filters.assets },
    ...vault.folders.map((folder) => ({ id: `folder:${folder.id}` as const, label: folder.name })),
  ]

  function openNewNote() {
    setEditingItem(null)
    setEditTitle('')
    setEditBody('')
    setEditFolderId(filter.startsWith('folder:') ? filter.slice('folder:'.length) : null)
    setEditorOpen(true)
  }

  function openEdit(item: SavedItem) {
    setEditingItem(item)
    if (item.kind === 'note') {
      setEditTitle(item.title)
      setEditBody(item.body)
    } else if (item.kind === 'link') {
      setEditTitle(item.title)
      setEditBody(item.note)
    } else if (item.kind === 'photo') {
      setEditTitle('')
      setEditBody(item.caption)
    } else {
      setEditTitle(`${item.symbol} · ${item.name}`)
      setEditBody(item.note)
    }
    setEditFolderId(item.folderId)
    setEditorOpen(true)
  }

  async function handleSaveEditor() {
    if (saving) return
    setSaving(true)
    setProblem(null)
    try {
      await saveTextEntry({
        body: editBody,
        folderId: editFolderId,
        id: editingItem?.id,
        title: editTitle,
      })
      setEditorOpen(false)
    } catch {
      setEditorOpen(false)
      setProblem(copy.failed)
    } finally {
      setSaving(false)
    }
  }

  async function handleAddPhoto() {
    const activeFolder = filter.startsWith('folder:') ? filter.slice('folder:'.length) : null
    setProblem(null)
    try {
      await pickAndSavePhoto({ folderId: activeFolder })
    } catch (error) {
      setProblem(error instanceof SavedUnavailable ? copy.failed : copy.photoNotSaved)
    }
  }

  async function handleCreateFolder() {
    setProblem(null)
    try {
      const created = await addSavedFolder(newFolderName)
      if (created) {
        setNewFolderName('')
        setFolderSheetOpen(false)
        setFilter(`folder:${created.id}`)
      }
    } catch {
      setFolderSheetOpen(false)
      setProblem(copy.failed)
    }
  }

  async function handleExportMarkdown() {
    const markdown = exportSavedAsMarkdown({
      folders: vault.folders,
      inboxLabel: copy.filters.inbox,
      items: filtered.length > 0 ? filtered : vault.items,
    })
    setExportSheetOpen(false)
    await Share.share({
      message: markdown,
      title: 'lunko-saved.md',
    })
  }

  if (vault.failed) {
    return (
      <View style={styles.root}>
        <Card style={styles.emptyCard}>
          <View style={[styles.emptyIcon, { backgroundColor: palette.mood.caution.tint }]}>
            <Icon color={palette.mood.caution.text} name="warning-circle" size={24} />
          </View>
          <Txt align="center" variant="subhead">
            {copy.failed}
          </Txt>
          <Button
            icon="arrow-clockwise"
            kind="secondary"
            loading={retrying}
            onPress={() => {
              setRetrying(true)
              void retrySavedLoad().finally(() => setRetrying(false))
            }}
            size="small"
          >
            {copy.tryAgain}
          </Button>
        </Card>
      </View>
    )
  }

  return (
    <View style={styles.root}>
      {ON_PHONE ? (
        <View style={styles.statusBar}>
          <View style={[styles.badge, { backgroundColor: palette.accentTint }]}>
            <Icon color={palette.accentText} name="lock" size={14} />
            <Txt color={palette.accentText} numberOfLines={1} variant="footnote" weight={600}>
              {copy.encryptedBadge}
            </Txt>
          </View>
          <InfoButton body={copy.encryptedInfoBody} size={18} title={copy.encryptedInfoTitle} />
          <View style={styles.flex} />
          {vault.items.length > 0 ? (
            <Pressable
              accessibilityLabel={copy.actions.exportMd}
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => setExportSheetOpen(true)}
              style={[styles.exportBtn, { backgroundColor: palette.sunken }]}
            >
              <Icon color={palette.text2} name="share-network" size={14} />
              <Txt numberOfLines={1} tone="secondary" variant="footnote" weight={600}>
                {copy.actions.exportMd}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={[styles.searchRow, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
        <Icon color={palette.text3} name="magnifying-glass" size={18} />
        <TextInput
          accessibilityLabel={copy.searchPlaceholder}
          onChangeText={setSearch}
          placeholder={copy.searchPlaceholder}
          placeholderTextColor={palette.text3}
          selectionColor={palette.accent}
          style={[styles.searchInput, textStyle('body', 400), { color: palette.text }]}
          value={search}
        />
        {search ? (
          <IconButton accessibilityLabel={copy.clearSearch} icon="x-circle" onPress={() => setSearch('')} />
        ) : null}
      </View>

      <ChipRow items={chipItems} onSelect={setFilter} selected={filter} />

      <View style={styles.quickRow}>
        <Button icon="plus" onPress={openNewNote} size="small" style={styles.flex}>
          {copy.actions.newNote}
        </Button>
        {ON_PHONE ? (
          <Button icon="image" kind="secondary" onPress={() => void handleAddPhoto()} size="small">
            {copy.actions.addPhoto}
          </Button>
        ) : null}
        <Button icon="plus-circle" kind="secondary" onPress={() => setFolderSheetOpen(true)} size="small">
          {copy.actions.newFolder}
        </Button>
      </View>

      {problem ? (
        <Txt color={palette.danger} variant="footnote">
          {problem}
        </Txt>
      ) : null}

      {filtered.length === 0 ? (
        <Card style={styles.emptyCard}>
          <View style={[styles.emptyIcon, { backgroundColor: palette.accentTint }]}>
            <Icon color={palette.accentText} name="bookmark-simple" size={24} />
          </View>
          <Txt align="center" variant="title3">
            {search.trim() ? copy.empty.noMatches : copy.empty.title}
          </Txt>
          {!search.trim() ? (
            <Txt align="center" tone="secondary" variant="subhead">
              {copy.empty.body}
            </Txt>
          ) : null}
        </Card>
      ) : (
        <View style={styles.items}>
          {filtered.map((item) => {
            const folderName = item.folderId
              ? (folderById.get(item.folderId)?.name ?? copy.filters.inbox)
              : copy.filters.inbox
            if (item.kind === 'asset') {
              return (
                <SavedAssetCardRow
                  folderName={folderName}
                  item={item}
                  key={item.id}
                  onDelete={() => setAskDelete(item.id)}
                  onEdit={() => openEdit(item)}
                />
              )
            }
            return (
              <SavedEntryCardRow
                folderName={folderName}
                item={item}
                key={item.id}
                onDelete={() => setAskDelete(item.id)}
                onEdit={() => openEdit(item)}
              />
            )
          })}
        </View>
      )}

      <Sheet onClose={() => setAskDelete(null)} open={askDelete !== null} title={copy.deleteSheet.title}>
        <Txt tone="secondary">{copy.deleteSheet.body}</Txt>
        <Button
          icon="trash"
          kind="danger"
          onPress={() => {
            if (askDelete) void removeSavedItem(askDelete)
            setAskDelete(null)
          }}
        >
          {copy.actions.delete}
        </Button>
        <Button kind="ghost" onPress={() => setAskDelete(null)}>
          {copy.actions.cancel}
        </Button>
      </Sheet>

      <Sheet
        onClose={() => setEditorOpen(false)}
        open={editorOpen}
        title={editingItem ? copy.editor.editTitle : copy.editor.newTitle}
      >
        <View style={styles.sheetBody}>
          {editingItem?.kind !== 'asset' && editingItem?.kind !== 'photo' ? (
            <TextInput
              accessibilityLabel={copy.editor.titlePlaceholder}
              onChangeText={setEditTitle}
              placeholder={copy.editor.titlePlaceholder}
              placeholderTextColor={palette.text3}
              selectionColor={palette.accent}
              style={[
                styles.titleInput,
                textStyle('body', 600),
                { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text },
              ]}
              value={editTitle}
            />
          ) : null}
          <TextInput
            accessibilityLabel={
              editingItem?.kind === 'asset' ? copy.editor.privateNoteLabel : copy.editor.bodyPlaceholder
            }
            multiline
            onChangeText={setEditBody}
            placeholder={
              editingItem?.kind === 'asset' ? copy.editor.privateNotePlaceholder : copy.editor.bodyPlaceholder
            }
            placeholderTextColor={palette.text3}
            selectionColor={palette.accent}
            style={[
              styles.bodyInput,
              textStyle('body', 400),
              { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text },
            ]}
            value={editBody}
          />
          <View style={styles.folderSection}>
            <Txt tone="secondary" variant="footnote">
              {copy.editor.folderLabel}
            </Txt>
            <View style={styles.folderWrap}>
              <FolderChip
                active={editFolderId === null}
                label={copy.filters.inbox}
                onPress={() => setEditFolderId(null)}
              />
              {vault.folders.map((folder) => (
                <FolderChip
                  active={editFolderId === folder.id}
                  key={folder.id}
                  label={folder.name}
                  onPress={() => setEditFolderId(folder.id)}
                />
              ))}
            </View>
          </View>
          <Button icon="check" loading={saving} onPress={() => void handleSaveEditor()}>
            {copy.actions.save}
          </Button>
        </View>
      </Sheet>

      <Sheet onClose={() => setFolderSheetOpen(false)} open={folderSheetOpen} title={copy.folderSheet.title}>
        <View style={styles.sheetBody}>
          <TextInput
            accessibilityLabel={copy.folderSheet.placeholder}
            onChangeText={setNewFolderName}
            placeholder={copy.folderSheet.placeholder}
            placeholderTextColor={palette.text3}
            selectionColor={palette.accent}
            style={[
              styles.titleInput,
              textStyle('body', 500),
              { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text },
            ]}
            value={newFolderName}
          />
          <Button icon="plus" onPress={() => void handleCreateFolder()}>
            {copy.folderSheet.create}
          </Button>
        </View>
      </Sheet>

      <Sheet onClose={() => setExportSheetOpen(false)} open={exportSheetOpen} title={copy.exportSheet.title}>
        <View style={styles.sheetBody}>
          <Well style={styles.well}>
            <Txt tone="secondary" variant="body">
              {copy.exportSheet.disclosure}
            </Txt>
          </Well>
          <Button icon="share-network" onPress={() => void handleExportMarkdown()}>
            {copy.exportSheet.confirm}
          </Button>
        </View>
      </Sheet>
    </View>
  )
}

function SavedEntryCardRow({
  folderName,
  item,
  onDelete,
  onEdit,
}: {
  folderName: string
  item: Exclude<SavedItem, SavedAssetCardItem>
  onDelete: () => void
  onEdit: () => void
}) {
  const copy = useSavedCopy()
  const palette = usePalette()
  const dateStr = shortDate(item.updatedAtMs)
  const [linkFailed, setLinkFailed] = useState(false)

  return (
    <Card style={styles.itemCard}>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          if (item.kind === 'link') {
            void openPersonalLink(item.url).then((opened) => setLinkFailed(!opened))
          } else {
            onEdit()
          }
        }}
        style={styles.itemBody}
      >
        {item.kind === 'photo' ? <SavedPhotoView label={copy.card.photoLabel} uri={item.localUri} /> : null}

        {item.kind === 'note' ? (
          <>
            {item.title ? <Txt variant="bodyStrong">{item.title}</Txt> : null}
            {item.body ? (
              <Txt numberOfLines={6} tone={item.title ? 'secondary' : 'primary'} variant="body">
                {item.body}
              </Txt>
            ) : null}
          </>
        ) : item.kind === 'link' ? (
          <>
            <View style={styles.linkHead}>
              <Icon color={palette.accentText} name="link" size={16} />
              <Txt color={palette.accentText} numberOfLines={1} style={styles.flex} variant="bodyStrong">
                {item.title}
              </Txt>
              <Icon color={palette.text3} name="arrow-square-out" size={16} />
            </View>
            {item.note ? (
              <Txt numberOfLines={4} tone="secondary" variant="subhead">
                {item.note}
              </Txt>
            ) : null}
            {linkFailed ? (
              <Txt accessibilityLiveRegion="polite" tone="secondary" variant="footnote">
                {copy.card.linkNotOpened}
              </Txt>
            ) : null}
          </>
        ) : item.caption ? (
          <Txt numberOfLines={4} variant="body">
            {item.caption}
          </Txt>
        ) : null}
      </Pressable>

      <View style={styles.itemFooter}>
        <Txt numberOfLines={1} style={styles.flex} tone="tertiary" variant="footnote">
          {`${folderName} · ${dateStr}`}
        </Txt>
        <IconButton accessibilityLabel={copy.actions.edit} icon="pencil-simple" onPress={onEdit} />
        <IconButton accessibilityLabel={copy.actions.delete} icon="trash" onPress={onDelete} />
      </View>
    </Card>
  )
}

function SavedAssetCardRow({
  folderName,
  item,
  onDelete,
  onEdit,
}: {
  folderName: string
  item: SavedAssetCardItem
  onDelete: () => void
  onEdit: () => void
}) {
  const copy = useSavedCopy()
  const lang = useUiLanguage()
  const palette = usePalette()
  const openAsset = useOpenAsset()
  const currency = useCurrency()
  const features = useFeatures()
  const rate = useUsdRate(currency, features.lens)

  const useCoin = item.assetKind === 'coin' && Boolean(item.coinId)
  const coinQuery = useCoinPage(features.lens && useCoin ? item.coinId : null)
  const tokenQuery = useTokenCard(item.mint, features.lens && !useCoin)

  const livePriceUsd = useCoin ? (coinQuery.data?.data.priceUsd ?? null) : (tokenQuery.data?.priceUsd ?? null)
  const liveImage = (useCoin ? coinQuery.data?.data.image : tokenQuery.data?.imageUrl) ?? item.image
  const delta = features.lens ? savedAssetDeltaPercent(item.priceAtSaveUsd, livePriceUsd) : null

  const livePriceText = livePriceUsd !== null && rate ? approxFiat(livePriceUsd * rate.perUsd, currency, lang) : null
  const savedPriceText =
    item.priceAtSaveUsd !== null && rate
      ? copy.card.savedPrice(approxFiat(item.priceAtSaveUsd * rate.perUsd, currency, lang))
      : copy.card.noSavedPrice

  function openAssetPage() {
    openAsset?.({
      ...(item.coinId ? { id: item.coinId } : { id: item.mint }),
      ...(liveImage ? { image: liveImage } : {}),
      kind: item.assetKind,
      mint: item.mint,
      name: item.name,
      symbol: item.symbol,
    })
  }

  return (
    <Card style={styles.itemCard}>
      <Pressable
        accessibilityRole={openAsset ? 'button' : undefined}
        disabled={!openAsset}
        onPress={openAssetPage}
        style={styles.assetMain}
      >
        <MarketUiLogo image={liveImage} seed={item.mint} size={42} symbol={item.symbol} />
        <View style={styles.flex}>
          <View style={styles.assetTitleRow}>
            <Txt numberOfLines={1} style={styles.flex} variant="bodyStrong">
              {item.symbol}
            </Txt>
            {livePriceText ? (
              <Txt numberOfLines={1} tabular variant="bodyStrong">
                {livePriceText}
              </Txt>
            ) : null}
          </View>
          <View style={styles.assetMetaWrap}>
            <Txt numberOfLines={1} tone="secondary" variant="footnote">
              {savedPriceText}
            </Txt>
            {delta !== null ? (
              <Txt color={changeTone(palette, delta).color} numberOfLines={1} tabular variant="footnote" weight={600}>
                {copy.card.sinceSaved(formatChange(delta, lang))}
              </Txt>
            ) : null}
          </View>
        </View>
      </Pressable>

      {item.note ? (
        <Well style={styles.noteWell}>
          <Txt numberOfLines={4} tone="secondary" variant="subhead">
            {item.note}
          </Txt>
        </Well>
      ) : null}

      <View style={styles.itemFooter}>
        <Txt numberOfLines={1} style={styles.flex} tone="tertiary" variant="footnote">
          {`${folderName} · ${shortDate(item.createdAtMs)}`}
        </Txt>
        <IconButton accessibilityLabel={copy.actions.edit} icon="pencil-simple" onPress={onEdit} />
        <IconButton accessibilityLabel={copy.actions.delete} icon="trash" onPress={onDelete} />
      </View>
    </Card>
  )
}

function FolderChip({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityRole="button"
      aria-selected={active}
      onPress={onPress}
      style={[
        styles.folderChip,
        {
          backgroundColor: active ? palette.accentTint : palette.sunken,
          borderColor: active ? alpha(palette.accentFill, 0.35) : 'transparent',
        },
      ]}
    >
      <Txt color={active ? palette.accentText : palette.text2} numberOfLines={1} variant="footnote" weight={600}>
        {label}
      </Txt>
    </Pressable>
  )
}

function shortDate(ms: number): string {
  const d = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(d.getDate())}.${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}`
}

/** A saved photo, opened into memory; a quiet empty frame while it opens or when it cannot be opened. */
function SavedPhotoView({ label, uri }: { label: string; uri: string }) {
  const palette = usePalette()
  const source = useSavedPhoto(uri)
  if (!source) return <View accessibilityLabel={label} style={[styles.photo, { backgroundColor: palette.sunken }]} />
  return <Image accessibilityLabel={label} source={{ uri: source }} style={styles.photo} />
}

const styles = StyleSheet.create({
  assetMain: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  assetMetaWrap: {
    alignItems: 'center',
    columnGap: space[2],
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 2,
  },
  assetTitleRow: { alignItems: 'center', flexDirection: 'row', gap: space[2], justifyContent: 'space-between' },
  badge: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[1],
    minHeight: 28,
    paddingHorizontal: space[3],
  },
  bodyInput: {
    borderRadius: radius.md,
    borderWidth: 1,
    minHeight: 112,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
    textAlignVertical: 'top',
  },
  emptyCard: { alignItems: 'center', gap: space[3], paddingVertical: space[6] },
  emptyIcon: { alignItems: 'center', borderRadius: 24, height: 48, justifyContent: 'center', width: 48 },
  exportBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[1],
    minHeight: 28,
    paddingHorizontal: space[3],
  },
  flex: { flex: 1 },
  folderChip: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: space[3],
  },
  folderSection: { gap: space[2] },
  folderWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  itemBody: { gap: space[2] },
  itemCard: { gap: space[3] },
  itemFooter: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
  items: { gap: space[3] },
  linkHead: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  noteWell: { paddingHorizontal: space[3], paddingVertical: space[2] },
  photo: { borderRadius: radius.md, height: 180, width: '100%' },
  quickRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  root: { gap: space[3] },
  searchInput: { flex: 1, minHeight: 42, paddingVertical: 0 },
  searchRow: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 44,
    paddingHorizontal: space[3],
  },
  sheetBody: { gap: space[3] },
  statusBar: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  titleInput: {
    borderRadius: radius.md,
    borderWidth: 1,
    minHeight: 44,
    paddingHorizontal: space[3],
  },
  well: { gap: space[2] },
})
