import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Input } from 'heroui-native/input'
import { useCallback, useEffect, useState } from 'react'
import { Text, View } from 'react-native'

import { type ModelDownload, onDeviceTranslation } from '@/adapters/translate/on-device'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { type ToolsActionStatus } from '@/features/tools/ui/tools-ui-action-card'
import { ToolsUiStatusAlert } from '@/features/tools/ui/tools-ui-status-alert'
import { formatError } from '@/features/wallet/util/format-error'

const LANGUAGES = [
  { code: 'uk', name: 'Ukrainian' },
  { code: 'en', name: 'English' },
  { code: 'ja', name: 'Japanese' },
] as const

type Target = 'en' | 'ja'

/** 200 characters of everyday Ukrainian: the size the release check measures. */
const SAMPLE =
  'Привіт! Завтра о сьомій вечора збираємося в кав’ярні біля парку. Візьми, будь ласка, фотоапарат і гарний настрій. ' +
  'Якщо запізнюєшся, напиши в чат, і ми замовимо тобі какао з корицею та тістечко. Бувай!'

const SERIES_RUNS = 10

interface Result {
  text: string
  ms: number
  warm: boolean
  detected: string
  detectMs: number
}

function megabytes(bytes: number) {
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

function seconds(ms: number) {
  return `${(ms / 1000).toFixed(1)} s`
}

/**
 * Device check: ML Kit models for Ukrainian, English and Japanese, their size on the phone,
 * and how fast 200 characters translate, cold and warm, with and without network.
 */
export function TranslateFeatureSpike() {
  const inBuild = onDeviceTranslation.isInBuild()
  const available = inBuild && onDeviceTranslation.isAvailable()
  const [models, setModels] = useState<string[] | null>(null)
  const [downloads, setDownloads] = useState<Record<string, ModelDownload>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [status, setStatus] = useState<ToolsActionStatus | null>(null)
  const [text, setText] = useState(SAMPLE)
  const [target, setTarget] = useState<Target>('en')
  const [result, setResult] = useState<Result | null>(null)
  const [series, setSeries] = useState<{ target: Target; times: number[] } | null>(null)

  const refresh = useCallback(
    () =>
      onDeviceTranslation
        .downloadedModels()
        .then(setModels)
        .catch((error: unknown) =>
          setStatus({ description: formatError(error), status: 'danger', title: 'Could not list the models' }),
        ),
    [],
  )

  useEffect(() => {
    if (available) void refresh()
  }, [available, refresh])

  async function run(task: string, action: () => Promise<void>) {
    if (busy) return
    setBusy(task)
    setStatus(null)
    try {
      await action()
    } catch (error) {
      setStatus({ description: formatError(error), status: 'danger', title: 'Failed' })
    } finally {
      setBusy(null)
    }
  }

  function download(code: string) {
    return run(`download:${code}`, async () => {
      const done = await onDeviceTranslation.downloadModel(code)
      setDownloads((current) => ({ ...current, [code]: done }))
      console.log(
        `[S-3] model ${code}: +${megabytes(done.bytes)} on the phone in ${seconds(done.ms)}; ` +
          `all translation models now ${megabytes(done.mlKitBytes)}`,
      )
      await refresh()
    })
  }

  function remove(code: string) {
    return run(`delete:${code}`, async () => {
      await onDeviceTranslation.deleteModel(code)
      setDownloads((current) => {
        const next = { ...current }
        delete next[code]
        return next
      })
      await refresh()
    })
  }

  async function translateOnce(): Promise<Result> {
    const detected = await onDeviceTranslation.identifyLanguage(text)
    const translated = await onDeviceTranslation.translate(text, 'uk', target)
    console.log(
      `[S-3] uk>${target} ${text.length} chars: ${translated.ms} ms (${translated.warm ? 'warm' : 'cold'}); ` +
        `language id ${detected.language} in ${detected.ms} ms`,
    )
    return { ...translated, detected: detected.language, detectMs: detected.ms }
  }

  function translate() {
    return run('translate', async () => setResult(await translateOnce()))
  }

  function translateCold() {
    return run('translate', async () => {
      onDeviceTranslation.releaseTranslators()
      setResult(await translateOnce())
    })
  }

  function translateSeries() {
    return run('series', async () => {
      const times: number[] = []
      for (let index = 0; index < SERIES_RUNS; index++) {
        const next = await translateOnce()
        times.push(next.ms)
        setResult(next)
      }
      const sorted = [...times].sort((a, b) => a - b)
      console.log(
        `[S-3] series uk>${target}: min ${sorted[0]} · median ${sorted[sorted.length >> 1]} · max ${sorted.at(-1)} ms`,
      )
      setSeries({ target, times })
    })
  }

  if (!available) {
    return (
      <ShellUiPage>
        <ToolsUiStatusAlert
          description={
            inBuild
              ? 'This phone has no Google Play services, which the translator needs.'
              : 'This build of the app has no translator. Install the latest development build.'
          }
          status="danger"
          title="Translation is not available"
        />
      </ShellUiPage>
    )
  }

  const sorted = series ? [...series.times].sort((a, b) => a - b) : null

  return (
    <ShellUiPage>
      <Card className="gap-3 p-4">
        <Card.Body className="gap-3">
          <View className="gap-1">
            <Card.Title className="text-xl font-bold">Language models</Card.Title>
            <Card.Description className="leading-relaxed">
              Each language is downloaded once. Translation then runs on this phone, also without network.
            </Card.Description>
          </View>
          {LANGUAGES.map((language) => {
            const isOnPhone = models?.includes(language.code) ?? false
            const done = downloads[language.code]
            return (
              <View className="flex-row items-center gap-2" key={language.code}>
                <View className="flex-1">
                  <Text className="text-base font-semibold text-neutral-900 dark:text-white">{language.name}</Text>
                  <Text className="text-xs text-neutral-500 dark:text-neutral-400">
                    {isOnPhone ? 'On the phone' : 'Not downloaded'}
                    {done ? ` · +${megabytes(done.bytes)} in ${seconds(done.ms)}` : ''}
                  </Text>
                </View>
                {isOnPhone ? (
                  <Button
                    isDisabled={busy !== null}
                    size="sm"
                    variant="outline"
                    onPress={() => void remove(language.code)}
                  >
                    {busy === `delete:${language.code}` ? 'Deleting…' : 'Delete'}
                  </Button>
                ) : (
                  <Button isDisabled={busy !== null} size="sm" onPress={() => void download(language.code)}>
                    {busy === `download:${language.code}` ? 'Downloading…' : 'Download'}
                  </Button>
                )}
              </View>
            )
          })}
        </Card.Body>
      </Card>

      <Card className="gap-3 p-4">
        <Card.Body className="gap-3">
          <View className="gap-1">
            <Card.Title className="text-xl font-bold">Translate</Card.Title>
            <Card.Description className="leading-relaxed">
              From Ukrainian, {text.length} characters. For the offline check, turn on airplane mode and translate
              again.
            </Card.Description>
          </View>
          <Input multiline onChangeText={setText} value={text} />
          <View className="flex-row gap-2">
            {(['en', 'ja'] as const).map((code) => (
              <Button
                className="flex-1"
                key={code}
                size="sm"
                variant={target === code ? 'primary' : 'outline'}
                onPress={() => setTarget(code)}
              >
                {code === 'en' ? 'To English' : 'To Japanese'}
              </Button>
            ))}
          </View>
          <Button isDisabled={busy !== null || !text.trim()} onPress={() => void translate()}>
            {busy === 'translate' ? 'Translating…' : 'Translate'}
          </Button>
          <View className="flex-row gap-2">
            <Button
              className="flex-1"
              isDisabled={busy !== null}
              size="sm"
              variant="outline"
              onPress={() => void translateCold()}
            >
              Cold start
            </Button>
            <Button
              className="flex-1"
              isDisabled={busy !== null}
              size="sm"
              variant="outline"
              onPress={() => void translateSeries()}
            >
              {busy === 'series' ? 'Running…' : `Run ${SERIES_RUNS} times`}
            </Button>
          </View>
          {status ? <ToolsUiStatusAlert {...status} /> : null}
          {result ? (
            <View className="gap-1 rounded-2xl bg-neutral-100 p-3 dark:bg-neutral-800">
              <Text className="text-neutral-900 dark:text-white">{result.text}</Text>
              <Text className="text-xs text-neutral-500 dark:text-neutral-400">
                {result.ms} ms · {result.warm ? 'warm' : 'first after opening the translator'} · language id{' '}
                {result.detected} in {result.detectMs} ms
              </Text>
              <Text className="text-xs text-neutral-500 dark:text-neutral-400">Translated by Google · ML Kit</Text>
            </View>
          ) : null}
          {sorted ? (
            <Text className="text-sm text-neutral-700 dark:text-neutral-200">
              {SERIES_RUNS} runs to {series?.target === 'ja' ? 'Japanese' : 'English'}: min {sorted[0]} ms · median{' '}
              {sorted[sorted.length >> 1]} ms · max {sorted.at(-1)} ms
            </Text>
          ) : null}
        </Card.Body>
      </Card>
    </ShellUiPage>
  )
}
