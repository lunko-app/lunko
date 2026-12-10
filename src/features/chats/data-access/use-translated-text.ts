import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

import { onDeviceTranslation } from '@/adapters/translate/on-device'
import { EDGE_URL } from '@/core/config'
import { useReaderLanguage } from '@/features/account/data-access/account-store'
import { rememberedTranslation, translateOnce } from '@/features/chats/util/translation-cache'
import { hasWordsToTranslate, translateKeeping } from '@/features/chats/util/translation-pieces'
import { formatError } from '@/features/wallet/util/format-error'

export type Translation =
  | { status: 'checking' }
  | { status: 'translating'; source: string }
  | { status: 'translated'; source: string; text: string; ms: number }
  | { status: 'same-language' }
  | { status: 'needs-model'; source: string; missing: string[] }
  | { status: 'downloading'; source: string }
  | { status: 'unavailable'; reason: string }

/** A model download that has not finished by then is treated as failed; ML Kit waits for a network. */
const DOWNLOAD_TIMEOUT_MS = 120_000
const REACH_TIMEOUT_MS = 4_000

/**
 * Whether the internet answers now: any answer from Lunko Edge's health check counts. Asked when a
 * message needs a language model the phone does not have, before any tap, so that without the
 * internet the reader sees one plain line instead of a download button (TC-15), and again when the
 * reader taps to download. A plain request with no body and no account: nothing about the message.
 */
async function online(): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REACH_TIMEOUT_MS)
  try {
    await fetch(`${EDGE_URL}/health`, { signal: controller.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** One answer about the internet serves every message on screen for a while. */
const REACH_KEPT_MS = 15_000
let reach: { at: number; answer: Promise<boolean> } | null = null

function reachable(): Promise<boolean> {
  if (reach && Date.now() - reach.at < REACH_KEPT_MS) return reach.answer
  reach = { answer: online(), at: Date.now() }
  return reach.answer
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No answer in ${ms} ms`)), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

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
        // Translated earlier in this run of the app (memory only): shown at once, no translator call.
        const known = rememberedTranslation(text, readerLanguage)
        if (known) return setTranslation({ ...known, status: 'translated' })
        if (!onDeviceTranslation.isInBuild() || !onDeviceTranslation.isAvailable()) {
          return setTranslation({
            reason: 'On-device translation is not available on this phone',
            status: 'unavailable',
          })
        }
        // Tickers, amounts, names, links and emoji alone: nothing to translate.
        if (!hasWordsToTranslate(text)) return setTranslation({ status: 'same-language' })
        const { language: source } = await onDeviceTranslation.identifyLanguage(text)
        if (cancelled) return
        if (source === 'und' || source === readerLanguage) return setTranslation({ status: 'same-language' })
        const downloaded = await onDeviceTranslation.downloadedModels()
        const missing = [source, readerLanguage].filter((code) => !downloaded.includes(code))
        if (missing.length > 0) {
          // Without the internet a model cannot arrive: the original and one plain line instead of
          // a download button (TC-15). Opening the chat with a network offers the download again.
          const canDownload = await reachable()
          if (cancelled) return
          return setTranslation(
            canDownload
              ? { missing, source, status: 'needs-model' }
              : { reason: 'The language model cannot be downloaded without the internet', status: 'unavailable' },
          )
        }
        setTranslation({ source, status: 'translating' })
        // Tickers, amounts, names, links and emoji come back exactly as they were («1 SOL», never «1 соль»).
        const done = await translateOnce(text, readerLanguage, async () => ({
          ...(await translateKeeping(text, readerLanguage, (words) =>
            onDeviceTranslation.translate(words, source, readerLanguage),
          )),
          source,
        }))
        // Time only: nothing about the message goes to the device log.
        console.info(`[translate] on device in ${done.ms} ms`)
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
        // ML Kit waits for a network without saying so: without one, say at once that it cannot translate.
        reach = null
        if (!(await reachable())) throw new Error('No internet connection')
        for (const code of missing) await withTimeout(onDeviceTranslation.downloadModel(code), DOWNLOAD_TIMEOUT_MS)
        modelsChanged()
      } catch (error) {
        // Without the internet a model cannot arrive: the reader keeps the original and one plain
        // line (TC-15). Opening the chat again offers the download again.
        console.warn('[translate] language model not downloaded:', formatError(error))
        setTranslation({ reason: 'The language model could not be downloaded', status: 'unavailable' })
      }
    })()
  }, [translation])

  return { download, translation }
}
