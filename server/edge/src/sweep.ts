// The sweep: what has to happen on time without a request to trigger it. On Vercel the scheduler calls
// `GET /cron/sweep` every five minutes with `Authorization: Bearer <CRON_SECRET>`; a local Edge runs it
// itself every minute (src/main.ts).
//
// 1. Notes when each reservation's wave opened for it, and deletes the reservations not moved to the
//    app 30 days after that (PRIVACY): the name is free again, the invite it counted is taken back.
// 2. Sends the one Telegram message to those whose wave is open, then forgets their chats. At most one
//    message, never two: a chat claimed by a run that died before marking it sent is forgotten unsent,
//    and so is one whose send may have gone out (no answer in time, a server error). At the first sign
//    that Telegram is down or refuses the bot, the run stops sending and leaves the rest as they were.
// 3. Thirty days after the last wave opened, forgets the Genesis Token hashes and the network hashes.
//
// One run on the Pro plan's five-minute schedule opens up to OPEN_BATCH × OPEN_ROUNDS reservations
// (20 000), lapses LAPSE_PER_RUN (200) and sends TELEGRAM_PER_RUN (400) messages; the rest wait for the
// next run.

import type { EdgeConfig } from './config.ts'
import { RESERVATION_TERM_MS, type ReservationStore } from './reservations.ts'
import { sendTelegramMessage, TELEGRAM_TEXT, telegramReady } from './telegram.ts'

/** Lapsed reservations deleted per run; the rest wait for the next run. */
export const LAPSE_PER_RUN = 200
/** Chats claimed per batch, and the most messages one run sends. */
export const TELEGRAM_BATCH = 25
export const TELEGRAM_PER_RUN = 400
/** One run stops sending this long after it started, well inside the function's 30 s. */
export const TELEGRAM_BUDGET_MS = 20_000
/** A chat claimed this long ago and never marked sent is forgotten unsent. */
export const TELEGRAM_STALE_MS = 10 * 60_000
/** A message that failed this many times is given up, and its chat forgotten. */
export const TELEGRAM_MAX_ATTEMPTS = 5

export interface SweepReport {
  opened: number
  lapsed: number
  purged: number
  telegram: {
    sent: number
    gone: number
    unsure: number
    retried: number
    dropped: number
    /** Telegram asked to slow down, or refused the bot (401, 404): nobody's attempt counted. */
    paused: boolean
    /** A send failed or may have gone out: the run stopped sending, the rest wait for the next one. */
    stopped: boolean
  }
}

export interface SweepDeps {
  config: EdgeConfig
  reservations: ReservationStore
  now: () => number
  /** One line per run, counts only. */
  log: (line: string) => void
  fetchImpl?: typeof fetch
}

export async function runSweep(deps: SweepDeps): Promise<SweepReport> {
  const { config, reservations, now } = deps
  // The Telegram budget counts from here: the database part of the run spends it too.
  const started = now()
  const openWave = config.reservations.openWave
  const { opened, lapsed, purged } = await reservations.sweep({
    openWave,
    termMs: RESERVATION_TERM_MS,
    limit: LAPSE_PER_RUN,
  })
  const telegram = { sent: 0, gone: 0, unsure: 0, retried: 0, dropped: 0, paused: false, stopped: false }

  if (telegramReady(config.telegram) && openWave > 0) {
    const done = () => telegram.sent + telegram.gone + telegram.unsure
    const spent = () => done() >= TELEGRAM_PER_RUN || now() - started >= TELEGRAM_BUDGET_MS
    send: while (!spent()) {
      const batch = await reservations.telegramDue({
        openWave,
        limit: Math.min(TELEGRAM_BATCH, TELEGRAM_PER_RUN - done()),
        staleMs: TELEGRAM_STALE_MS,
      })
      telegram.dropped += batch.dropped
      if (batch.due.length === 0) break
      // What this run will not try goes back unclaimed, its attempts untouched.
      const releaseFrom = async (index: number) => {
        for (const rest of batch.due.slice(index)) await reservations.telegramRelease(rest.subject)
      }
      for (const [index, wait] of batch.due.entries()) {
        // The budget is checked before every send.
        if (spent()) {
          await releaseFrom(index)
          break send
        }
        const result = await sendTelegramMessage(
          config.telegram,
          wait.chatId,
          TELEGRAM_TEXT.wave[wait.locale],
          deps.fetchImpl,
        )
        if (result.status === 'sent' || result.status === 'gone') {
          await reservations.telegramSent(wait.subject)
          telegram[result.status] += 1
          continue
        }
        if (result.status === 'paused' || (result.status === 'retry' && result.retryAfterSeconds !== null)) {
          // Telegram asked to slow down, or refuses the bot: this chat and the rest go back as they were.
          await releaseFrom(index)
          telegram.paused = true
          break send
        }
        if (result.status === 'unsure') {
          // It may have gone out: forgotten, never sent twice.
          await reservations.telegramSent(wait.subject)
          telegram.unsure += 1
        } else {
          // It surely did not go out: one attempt counts, on this chat only.
          if ((await reservations.telegramRetry(wait.subject, TELEGRAM_MAX_ATTEMPTS)) === 'dropped')
            telegram.dropped += 1
          telegram.retried += 1
        }
        // Either way Telegram may be down: the run stops sending, and nobody else pays an attempt for it.
        await releaseFrom(index + 1)
        telegram.stopped = true
        break send
      }
    }
  }

  deps.log(
    `sweep opened=${opened} lapsed=${lapsed} purged=${purged} telegram sent=${telegram.sent} gone=${telegram.gone}` +
      ` unsure=${telegram.unsure} retried=${telegram.retried} dropped=${telegram.dropped}` +
      `${telegram.paused ? ' paused' : ''}${telegram.stopped ? ' stopped' : ''}`,
  )
  return { opened, lapsed, purged, telegram }
}
