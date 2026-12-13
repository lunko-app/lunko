import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'

import { SAVED_COPY } from '@/features/saved/saved-copy'
import {
  addSavedFolder,
  saveAssetCard,
  type SavedAssetCardItem,
  useSavedVault,
} from '@/features/saved/data-access/saved-store'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { Sheet } from '@/ui/sheet'
import { Well } from '@/ui/surface'
import { textStyle, Txt } from '@/ui/text'

// Reusable sheet to save an asset / Living Card (or tokenized stock goal) to «Збережене» / "Saved"
// with a private encrypted note, folder choice, current USD price baseline, and optional Token-2022
// multiplier baseline.

export function SaveAssetSheet({
  assetKind,
  coinId,
  existing,
  image,
  mint,
  mode = 'saved',
  multiplierAtSave,
  name,
  onClose,
  open,
  priceUsd,
  symbol,
}: {
  assetKind: 'coin' | 'token' | 'stock'
  coinId?: string | null
  existing?: SavedAssetCardItem | null
  image?: string | null
  mint: string
  /** `'savings'` adds the tokenized-stock Savings goal copy & non-custodial disclosure. */
  mode?: 'saved' | 'savings'
  multiplierAtSave?: number | null
  name: string
  onClose: () => void
  open: boolean
  priceUsd: number | null
  symbol: string
}) {
  const copy = useCopy(SAVED_COPY)
  const palette = usePalette()
  const vault = useSavedVault()

  const [note, setNote] = useState(existing?.note ?? '')
  const [folderId, setFolderId] = useState<string | null>(existing?.folderId ?? null)
  const [newFolderName, setNewFolderName] = useState('')
  const [addingFolder, setAddingFolder] = useState(false)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const sheetTitle =
    mode === 'savings'
      ? copy.stockMoney.savingsSheetTitle(symbol || name)
      : `${copy.actions.saveCard} · ${symbol || name}`

  async function handleCreateFolder() {
    setProblem(null)
    try {
      const created = await addSavedFolder(newFolderName)
      if (created) {
        setFolderId(created.id)
        setNewFolderName('')
        setAddingFolder(false)
      }
    } catch {
      setProblem(copy.failed)
    }
  }

  async function handleSave() {
    if (saving) return
    setSaving(true)
    setProblem(null)
    try {
      await saveAssetCard({
        assetKind,
        coinId: coinId ?? null,
        folderId,
        image: image ?? null,
        mint,
        multiplierAtSave: multiplierAtSave ?? null,
        name: name || symbol,
        note,
        priceAtSaveUsd: priceUsd,
        symbol: symbol || name,
      })
      onClose()
    } catch {
      setProblem(copy.failed)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet onClose={onClose} open={open} title={sheetTitle}>
      <View style={styles.body}>
        {mode === 'savings' ? (
          <Well style={styles.well}>
            <Txt tone="secondary" variant="subhead">
              {copy.stockMoney.savingsSheetBody}
            </Txt>
            <View style={styles.ruleRow}>
              <Icon color={palette.accentText} name="shield-check" size={16} />
              <Txt style={styles.flex} tone="secondary" variant="footnote">
                {copy.stockMoney.savingsNonCustodial}
              </Txt>
            </View>
          </Well>
        ) : null}

        <View style={styles.field}>
          <Txt tone="secondary" variant="footnote">
            {copy.editor.privateNoteLabel}
          </Txt>
          <TextInput
            accessibilityLabel={copy.editor.privateNoteLabel}
            multiline
            onChangeText={setNote}
            placeholder={copy.editor.privateNotePlaceholder}
            placeholderTextColor={palette.text3}
            selectionColor={palette.accent}
            style={[
              styles.input,
              textStyle('body', 400),
              { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text },
            ]}
            value={note}
          />
        </View>

        <View style={styles.field}>
          <Txt tone="secondary" variant="footnote">
            {copy.editor.folderLabel}
          </Txt>
          <View style={styles.folders}>
            <FolderPill active={folderId === null} label={copy.filters.inbox} onPress={() => setFolderId(null)} />
            {vault.folders.map((folder) => (
              <FolderPill
                active={folderId === folder.id}
                key={folder.id}
                label={folder.name}
                onPress={() => setFolderId(folder.id)}
              />
            ))}
            <Pressable
              accessibilityLabel={copy.folderSheet.title}
              accessibilityRole="button"
              onPress={() => setAddingFolder((prev) => !prev)}
              style={[styles.folderAdd, { backgroundColor: palette.sunken }]}
            >
              <Icon color={palette.text2} name="plus" size={14} />
              <Txt tone="secondary" variant="footnote">
                {copy.actions.newFolder}
              </Txt>
            </Pressable>
          </View>
          {addingFolder ? (
            <View style={styles.newFolderRow}>
              <TextInput
                accessibilityLabel={copy.folderSheet.placeholder}
                onChangeText={setNewFolderName}
                placeholder={copy.folderSheet.placeholder}
                placeholderTextColor={palette.text3}
                selectionColor={palette.accent}
                style={[
                  styles.folderInput,
                  textStyle('subhead', 400),
                  { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text },
                ]}
                value={newFolderName}
              />
              <Button kind="secondary" onPress={() => void handleCreateFolder()} size="small">
                {copy.folderSheet.create}
              </Button>
            </View>
          ) : null}
        </View>

        {problem ? (
          <Txt color={palette.danger} variant="footnote">
            {problem}
          </Txt>
        ) : null}

        <Button
          icon={mode === 'savings' ? 'piggy-bank' : 'bookmark-simple'}
          loading={saving}
          onPress={() => void handleSave()}
        >
          {mode === 'savings' ? copy.stockMoney.savingsSaveAction : copy.actions.save}
        </Button>
      </View>
    </Sheet>
  )
}

function FolderPill({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[
        styles.folderPill,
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

const styles = StyleSheet.create({
  body: { gap: space[4] },
  field: { gap: space[2] },
  flex: { flex: 1 },
  folderAdd: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[1],
    minHeight: 32,
    paddingHorizontal: space[3],
  },
  folderInput: {
    borderRadius: radius.md,
    borderWidth: 1,
    flex: 1,
    minHeight: 40,
    paddingHorizontal: space[3],
  },
  folderPill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: space[3],
  },
  folders: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  input: {
    borderRadius: radius.md,
    borderWidth: 1,
    minHeight: 76,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
    textAlignVertical: 'top',
  },
  newFolderRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  ruleRow: { alignItems: 'flex-start', flexDirection: 'row', gap: space[2] },
  well: { gap: space[2] },
})
