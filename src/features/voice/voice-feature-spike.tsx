import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import {
  AudioEncodingAndroid,
  ExpoSpeechRecognitionModule,
  type ExpoSpeechRecognitionResultEvent,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition'
import { useEffect, useRef, useState } from 'react'
import { Platform, Text, View } from 'react-native'

import { onDeviceTranslation } from '@/adapters/translate/on-device'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { type ToolsActionStatus } from '@/features/tools/ui/tools-ui-action-card'
import { ToolsUiStatusAlert } from '@/features/tools/ui/tools-ui-status-alert'
import { wordAccuracy } from '@/features/voice/util/word-accuracy'
import { formatError } from '@/features/wallet/util/format-error'

const LOCALE = 'uk-UA'

/** About ten seconds of everyday Ukrainian, read aloud for the check. */
const REFERENCE =
  'Привіт! Це перевірка розпізнавання голосу на телефоні. Завтра о сьомій вечора зустрінемось у кав’ярні біля парку, ' +
  'візьми фотоапарат і гарний настрій. Дякую!'

type Phase = 'idle' | 'recording' | 'recognizing'

interface Measurement {
  recognizeMs: number
  translateMs: number | null
  transcript: string
  translation: string | null
  accuracy: ReturnType<typeof wordAccuracy>
}

interface Support {
  /** Android 13 or newer: on-device recognizer, recording to a file and recognizing a file. */
  isRecentAndroid: boolean
  onDevice: boolean
  services: string[]
  installedLocales: string[] | null
  /** Languages the on-device recognizer offers, installed or downloadable. */
  offeredLocales: string[] | null
}

function isUkrainian(locale: string) {
  return locale.toLowerCase().startsWith('uk')
}

function ukrainianState(support: Support) {
  if (!support.installedLocales || !support.offeredLocales) return 'checking…'
  if (support.installedLocales.some(isUkrainian)) return 'installed'
  return support.offeredLocales.some(isUkrainian) ? 'can be downloaded' : 'not offered on this phone'
}

function readSupport(): Support {
  const isRecentAndroid = Platform.OS === 'android' && Number(Platform.Version) >= 33
  return {
    installedLocales: null,
    isRecentAndroid,
    offeredLocales: null,
    onDevice: isRecentAndroid && ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
    services: Platform.OS === 'android' ? ExpoSpeechRecognitionModule.getSpeechRecognitionServices() : [],
  }
}

function finalText(event: ExpoSpeechRecognitionResultEvent) {
  return event.results[0]?.transcript?.trim() ?? ''
}

/**
 * Device check (voice messages): how long a ten-second Ukrainian voice message takes from
 * arrival to translated text, and how many words the phone recognizes correctly. Recognition
 * runs only in on-device mode, so the audio stays on the phone.
 */
export function VoiceFeatureSpike() {
  const [support, setSupport] = useState<Support>(readSupport)
  const [phase, setPhase] = useState<Phase>('idle')
  const [status, setStatus] = useState<ToolsActionStatus | null>(null)
  const [recordingUri, setRecordingUri] = useState<string | null>(null)
  const [liveText, setLiveText] = useState('')
  const [measurement, setMeasurement] = useState<Measurement | null>(null)
  const finals = useRef<string[]>([])
  const startedAt = useRef(0)
  const mode = useRef<'live' | 'file'>('live')
  const fileRunning = useRef(false)

  useEffect(() => {
    if (!support.onDevice) return
    ExpoSpeechRecognitionModule.getSupportedLocales({})
      .then(({ installedLocales, locales }) => {
        const ukrainian = installedLocales.some(isUkrainian)
          ? 'installed'
          : locales.some(isUkrainian)
            ? 'downloadable'
            : 'not offered'
        console.log(
          `[voice-check] on-device recognizer: Ukrainian ${ukrainian}; ` +
            `${locales.length} languages offered, ${installedLocales.length} installed`,
        )
        setSupport((current) => ({ ...current, installedLocales, offeredLocales: locales }))
      })
      .catch(() => setSupport((current) => ({ ...current, installedLocales: [], offeredLocales: [] })))
  }, [support.onDevice])

  async function finishFile() {
    const recognizeMs = Date.now() - startedAt.current
    const transcript = finals.current.join(' ').trim()
    const accuracy = wordAccuracy(REFERENCE, transcript)
    let translation: string | null = null
    let translateMs: number | null = null
    try {
      if (transcript) {
        const translated = await onDeviceTranslation.translate(transcript, 'uk', 'en')
        translation = translated.text
        translateMs = translated.ms
      }
    } catch (error) {
      setStatus({
        description: `${formatError(error)} Download Ukrainian and English on the Translation screen.`,
        status: 'danger',
        title: 'Not translated',
      })
    }
    console.log(
      `[voice-check] ${LOCALE} on device: recognized in ${recognizeMs} ms, translated in ${translateMs ?? '—'} ms; ` +
        `words ${accuracy.referenceWords}, errors ${accuracy.errors}, accuracy ${(accuracy.accuracy * 100).toFixed(0)} %`,
    )
    setMeasurement({ accuracy, recognizeMs, transcript, translateMs, translation })
    setPhase('idle')
  }

  useSpeechRecognitionEvent('result', (event) => {
    const text = finalText(event)
    if (event.isFinal) {
      if (text) finals.current.push(text)
      setLiveText(finals.current.join(' '))
    } else if (mode.current === 'live') {
      setLiveText([...finals.current, text].join(' '))
    }
  })

  useSpeechRecognitionEvent('audioend', (event) => {
    if (mode.current === 'live' && event.uri) setRecordingUri(event.uri)
  })

  useSpeechRecognitionEvent('error', (event) => {
    fileRunning.current = false
    setStatus({ description: `${event.error}: ${event.message}`, status: 'danger', title: 'Recognition failed' })
    setPhase('idle')
  })

  useSpeechRecognitionEvent('end', () => {
    if (mode.current === 'file' && fileRunning.current) {
      fileRunning.current = false
      void finishFile()
    } else {
      setPhase('idle')
    }
  })

  async function record() {
    setStatus(null)
    setMeasurement(null)
    setRecordingUri(null)
    const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync()
    if (!permission.granted) {
      setStatus({ description: 'Allow the microphone to record.', status: 'danger', title: 'No microphone' })
      return
    }
    finals.current = []
    setLiveText('')
    mode.current = 'live'
    setPhase('recording')
    ExpoSpeechRecognitionModule.start({
      continuous: true,
      interimResults: true,
      lang: LOCALE,
      recordingOptions: { persist: true },
      requiresOnDeviceRecognition: true,
    })
  }

  function recognizeRecording() {
    if (!recordingUri) return
    setStatus(null)
    setMeasurement(null)
    finals.current = []
    mode.current = 'file'
    fileRunning.current = true
    setPhase('recognizing')
    startedAt.current = Date.now()
    ExpoSpeechRecognitionModule.start({
      audioSource: {
        audioChannels: 1,
        audioEncoding: AudioEncodingAndroid.ENCODING_PCM_16BIT,
        sampleRate: 16000,
        uri: recordingUri,
      },
      continuous: true,
      interimResults: false,
      lang: LOCALE,
      requiresOnDeviceRecognition: true,
    })
  }

  async function downloadModel() {
    setStatus(null)
    try {
      const result = await ExpoSpeechRecognitionModule.androidTriggerOfflineModelDownload({ locale: LOCALE })
      setStatus({
        description: `${result.status}: ${result.message}`,
        status: 'success',
        title: 'Ukrainian speech model',
      })
    } catch (error) {
      setStatus({ description: formatError(error), status: 'danger', title: 'Model not downloaded' })
    }
  }

  if (!support.onDevice) {
    return (
      <ShellUiPage>
        <ToolsUiStatusAlert
          description={
            support.isRecentAndroid
              ? 'This phone has no on-device speech recognizer. Audio is never sent to a server for this check.'
              : 'The check needs Android 13 or newer.'
          }
          status="danger"
          title="On-device recognition is not available"
        />
      </ShellUiPage>
    )
  }

  const hasUkrainian = support.installedLocales?.some(isUkrainian) ?? false

  return (
    <ShellUiPage>
      <Card className="gap-3 p-4">
        <Card.Body className="gap-3">
          <View className="gap-1">
            <Card.Title className="text-xl font-bold">Speech recognizer</Card.Title>
            <Card.Description className="leading-relaxed">
              On-device mode only: the recording and the recognition stay on this phone.
            </Card.Description>
          </View>
          <Text className="text-xs text-neutral-500 dark:text-neutral-400">
            Services {support.services.join(', ') || 'none'} · installed languages{' '}
            {support.installedLocales === null ? '…' : support.installedLocales.join(', ') || 'none'}
          </Text>
          <Text className="text-base font-semibold text-neutral-900 dark:text-white">
            Ukrainian on the phone: {ukrainianState(support)}
          </Text>
          {!hasUkrainian ? (
            <Button variant="outline" onPress={() => void downloadModel()}>
              Download the Ukrainian speech model
            </Button>
          ) : null}
        </Card.Body>
      </Card>

      <Card className="gap-3 p-4">
        <Card.Body className="gap-3">
          <View className="gap-1">
            <Card.Title className="text-xl font-bold">Voice message</Card.Title>
            <Card.Description className="leading-relaxed">
              1. Tap Record and read the text aloud, then Stop. 2. Recognize the recording, as if it had just arrived.
            </Card.Description>
          </View>
          <Text className="text-base leading-relaxed text-neutral-900 dark:text-white">{REFERENCE}</Text>
          {phase === 'recording' ? (
            <Button variant="danger" onPress={() => ExpoSpeechRecognitionModule.stop()}>
              Stop
            </Button>
          ) : (
            <Button isDisabled={phase !== 'idle'} onPress={() => void record()}>
              {recordingUri ? 'Record again' : 'Record'}
            </Button>
          )}
          {liveText && phase === 'recording' ? (
            <Text className="text-sm text-neutral-600 dark:text-neutral-300">{liveText}</Text>
          ) : null}
          <Button isDisabled={!recordingUri || phase !== 'idle'} variant="outline" onPress={recognizeRecording}>
            {phase === 'recognizing' ? 'Recognizing…' : 'Recognize the recording'}
          </Button>
          {status ? <ToolsUiStatusAlert {...status} /> : null}
          {measurement ? (
            <View className="gap-2 rounded-2xl bg-neutral-100 p-3 dark:bg-neutral-800">
              <Text className="text-base font-semibold text-neutral-900 dark:text-white">
                {((measurement.recognizeMs + (measurement.translateMs ?? 0)) / 1000).toFixed(1)} s to translated text ·{' '}
                {(measurement.accuracy.accuracy * 100).toFixed(0)} % of words right
              </Text>
              <Text className="text-xs text-neutral-500 dark:text-neutral-400">
                Recognized in {measurement.recognizeMs} ms · translated in {measurement.translateMs ?? '—'} ms ·{' '}
                {measurement.accuracy.errors} errors in {measurement.accuracy.referenceWords} words
              </Text>
              <Text className="text-sm text-neutral-900 dark:text-white">{measurement.transcript || '—'}</Text>
              {measurement.translation ? (
                <>
                  <Text className="text-sm text-neutral-700 dark:text-neutral-200">{measurement.translation}</Text>
                  <Text className="text-xs text-neutral-500 dark:text-neutral-400">Translated by Google · ML Kit</Text>
                </>
              ) : null}
            </View>
          ) : null}
        </Card.Body>
      </Card>
    </ShellUiPage>
  )
}
