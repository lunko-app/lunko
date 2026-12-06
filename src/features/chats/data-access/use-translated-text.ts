import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

import { onDeviceTranslation } from '@/adapters/translate/on-device'
import { useReaderLanguage } from '@/features/account/data-access/account-store'
import { formatError } from '@/features/wallet/util/format-error'

export type Translation =
  | { status: 'checking' }
  | { status: 'translating'; source: string }
  | { status: 'translated'; source: string; text: string; ms: number }
  | { status: 'same-language' }
  | { status: 'needs-model'; source: string; missing: string[] }
  | { status: 'downloading'; source: string }
  | { status: 'unavailable'; reason: string }

// Every text on screen re-checks the models after any download, so one download serves them all.
let modelsVersion = 0
const modelListeners = new Set<() => void>()

function modelsChanged() {
  modelsVersion += 1
  for (const listener of modelListeners) listener()
}

function subscribeModels(listener: () => void) {
  modelListeners.add(listener)
  return () => {
    modelListeners.delete(listener)
  }
}

/**
 * Translates an incoming text into the reader's language on this phone (Google ML Kit). The text
 * never leaves the phone; a missing language model is downloaded only when the reader asks.
 */
export function useTranslatedText(text: string, enabled: boolean): { translation: Translation; download(): void } {
  const [translation, setTranslation] = useState<Translation>({ status: 'checking' })
  const models = useSyncExternalStore(subscribeModels, () => modelsVersion)
  const readerLanguage = useReaderLanguage()

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void (async () => {
      try {
        if (!onDeviceTranslation.isInBuild() || !onDeviceTranslation.isAvailable()) {
          return setTranslation({
            reason: 'On-device translation is not available on this phone',
            status: 'unavailable',
          })
        }
        const { language: source } = await onDeviceTranslation.identifyLanguage(text)
        if (cancelled) return
        if (source === 'und' || source === readerLanguage) return setTranslation({ status: 'same-language' })
        const downloaded = await onDeviceTranslation.downloadedModels()
        const missing = [source, readerLanguage].filter((code) => !downloaded.includes(code))
        if (missing.length > 0) return setTranslation({ missing, source, status: 'needs-model' })
        setTranslation({ source, status: 'translating' })
        const done = await onDeviceTranslation.translate(text, source, readerLanguage)
        if (!cancelled) setTranslation({ ms: done.ms, source, status: 'translated', text: done.text })
      } catch (error) {
        // The bubble gets a plain sentence; the technical reason goes to the device log only.
        console.warn('On-device translation failed:', formatError(error))
        if (!cancelled)
          setTranslation({ reason: 'Could not translate this message on this phone.', status: 'unavailable' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [enabled, models, readerLanguage, text])

  const download = useCallback(() => {
    if (translation.status !== 'needs-model') return
    const { missing, source } = translation
    setTranslation({ source, status: 'downloading' })
    void (async () => {
      try {
        for (const code of missing) await onDeviceTranslation.downloadModel(code)
      } finally {
        modelsChanged()
      }
    })()
  }, [translation])

  return { download, translation }
}
