import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import type { MessagingText } from '@/adapters/messaging/xmtp'
import { TRANSLATE_WITH_GOOGLE } from '@/adapters/translate/google-attribution'
import { useReaderLanguage } from '@/features/account/data-access/account-store'
import { CHATS_COPY, languageNameIn } from '@/features/chats/chats-copy'
import { useTranslatedText } from '@/features/chats/data-access/use-translated-text'
import { ChatUiGoogleBadge } from '@/features/chats/ui/chat-ui-google-badge'
import { languageName } from '@/features/chats/util/reader-language'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { MessageTxt, Txt } from '@/ui/text'

// A text message. Incoming texts are translated on this phone into the reader's language:
// the text never leaves the phone. Under a translation one line: Google's mark, which opens what the
// translation on this phone is, and "Original", which shows the original.

function time(date: Date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function ChatUiTextBubble({ text }: { text: MessagingText }) {
  const palette = usePalette()
  const copy = useCopy(CHATS_COPY)
  if (text.fromMe) {
    return (
      <View style={[styles.bubble, styles.out, { backgroundColor: palette.bubbleOut }]}>
        <MessageTxt color={palette.bubbleText} variant="body">
          {text.text}
        </MessageTxt>
        <View style={styles.meta}>
          {/* On its way: a clock beside the time, in the line the time already takes. */}
          {text.delivery === 'sending' ? (
            <Icon accessibilityLabel={copy.sending} color={palette.bubbleMeta} name="clock" size={12} />
          ) : null}
          <Txt color={palette.bubbleMeta} tabular variant="caption" weight={500}>
            {time(text.sentAt)}
          </Txt>
        </View>
      </View>
    )
  }
  return <IncomingBubble text={text} />
}

function IncomingBubble({ text }: { text: MessagingText }) {
  const features = useFeatures()
  const { download, translation } = useTranslatedText(text.text, features.translate)
  const readerLanguage = useReaderLanguage()
  const lang = useUiLanguage()
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  const [showOriginal, setShowOriginal] = useState(false)
  const translated = features.translate && translation.status === 'translated'
  const translateTone = palette.mood.translate
  const name = (code: string) => languageNameIn(lang, code, languageName)

  return (
    <View
      style={[
        styles.bubble,
        styles.in,
        {
          backgroundColor: palette.bubbleIn,
          borderColor: palette.dark ? 'transparent' : palette.border,
          boxShadow: palette.dark ? undefined : '0px 1px 2px 0px #4C2FA00F',
        },
      ]}
    >
      <MessageTxt color={palette.bubbleText} variant="body">
        {translated && translation.status === 'translated' ? translation.text : text.text}
      </MessageTxt>

      {features.translate && (translation.status === 'checking' || translation.status === 'translating') ? (
        <View style={styles.line}>
          <Icon color={translateTone.text} name="translate" size={14} />
          <Txt color={translateTone.text} variant="footnote">
            {copy.translating(name(readerLanguage))}
          </Txt>
        </View>
      ) : null}

      {translated && showOriginal ? (
        <MessageTxt color={palette.bubbleMeta} style={styles.original} variant="subhead">
          {text.text}
        </MessageTxt>
      ) : null}

      {features.translate && (translation.status === 'needs-model' || translation.status === 'downloading') ? (
        <View style={styles.translated}>
          {/* The language pair stays on the bubble; how the download works waits under (i). */}
          {/* One line: Android otherwise moved the last word of some pairs ("japonais → français") onto a second line
              the view never showed, while the view kept its width. A pair too long for the bubble ends in an ellipsis. */}
          <View style={styles.route}>
            <Txt color={palette.bubbleMeta} numberOfLines={1} style={styles.routeText} variant="footnote">
              {`${name(translation.source)} → ${name(readerLanguage)}`}
            </Txt>
            <InfoButton body={copy.translationInfo} size={16} title={copy.translationInfoTitle} />
          </View>
          <Button
            icon="translate"
            kind="secondary"
            loading={translation.status === 'downloading'}
            onPress={download}
            size="small"
          >
            {translation.status === 'downloading' ? copy.downloading : TRANSLATE_WITH_GOOGLE}
          </Button>
        </View>
      ) : null}

      {features.translate && translation.status === 'unavailable' ? (
        <View style={styles.line}>
          <Icon color={palette.bubbleMeta} name="translate" size={14} />
          <Txt color={palette.bubbleMeta} variant="footnote">
            {copy.translationUnavailable}
          </Txt>
        </View>
      ) : null}

      {/* Google's mark, "Original" and the time share one line, so a translated bubble stays compact. */}
      <View style={styles.footer}>
        {translated ? (
          <View style={styles.line}>
            <InfoButton
              accessibilityLabel={copy.translated}
              body={copy.translationInfo}
              title={copy.translationInfoTitle}
            >
              <ChatUiGoogleBadge />
            </InfoButton>
            <Txt color={translateTone.text} variant="footnote">
              ·
            </Txt>
            <Pressable
              accessibilityLabel={showOriginal ? copy.hideOriginalLabel : copy.showOriginalLabel}
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => setShowOriginal((value) => !value)}
            >
              <Txt color={translateTone.text} variant="footnote" weight={700}>
                {showOriginal ? copy.hideOriginal : copy.showOriginal}
              </Txt>
            </Pressable>
          </View>
        ) : null}
        <Txt color={palette.bubbleMeta} style={styles.time} tabular variant="caption" weight={500}>
          {time(text.sentAt)}
        </Txt>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  footer: { alignItems: 'center', flexDirection: 'row', gap: space[2], justifyContent: 'space-between' },
  time: { marginLeft: 'auto' },
  bubble: { gap: space[1], maxWidth: '85%', paddingHorizontal: space[3] + 2, paddingVertical: space[2] + 2 },
  in: {
    alignSelf: 'flex-start',
    borderBottomLeftRadius: 6,
    borderRadius: radius.bubble,
    borderWidth: 1,
  },
  line: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[1] },
  meta: { alignItems: 'center', flexDirection: 'row', gap: space[1], justifyContent: 'flex-end' },
  original: { paddingTop: 2 },
  out: { alignSelf: 'flex-end', borderBottomRightRadius: 6, borderRadius: radius.bubble },
  route: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
  routeText: { flexShrink: 1 },
  translated: { gap: space[2], paddingTop: 2 },
})
