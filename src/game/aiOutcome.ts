// How the AI panel tells how its own request ended, and whether Undo would take it back. Kept out of the component, so it can be tested.

import type { LogEntry, Seat } from '../../shared/game.ts'
import { aiEntryReason, aiEntryText, type AiEntry, type AiReason } from '../../shared/protocol.ts'
import type { AiResult } from './useLocalGame.ts'

/** How a request ended: from its result, or from its reply in the chat when the result was lost (a reconnect). */
export interface Outcome {
  ok: boolean
  reason: AiReason
  message: string
  changed: boolean
  /** Its reply is in the chat, so the chat already says what went wrong. */
  inChat: boolean
}

/**
 * The request's question or reply in the chat, on the seat this browser is on now. The seat too,
 * since the other player could copy an id they saw, and a request asked from the other seat (before
 * a move with hello) is that seat's.
 */
export function entryOf(transcript: AiEntry[], seat: Seat, id: string, from: AiEntry['from']): AiEntry | undefined {
  return transcript.find((entry) => entry.from === from && entry.seat === seat && entry.requestId === id)
}

/** How the request `id` ended, or null while it hasn't. */
export function outcomeOf(id: string, seat: Seat, transcript: AiEntry[], result: AiResult | null): Outcome | null {
  const reply = entryOf(transcript, seat, id, 'ai')
  if (result?.id === id) {
    return { ok: result.ok, reason: result.reason, message: result.message, changed: result.changes > 0, inChat: reply !== undefined }
  }
  if (!reply) return null
  const reason = aiEntryReason(reply)
  return { ok: reason === 'ok', reason, message: aiEntryText(reply), changed: reply.changed === true, inChat: true }
}

/**
 * Whether Undo would take back the changes of the request `id` now. The room stores, with the
 * reply, the newest game log line the changes wrote. While that is still the newest line in the game
 * and this player can undo, nothing has been done since. Anything else (a move by another tab,
 * Undo, a chat stored before replies had it) leaves the hint out rather than risk pointing at the
 * wrong action.
 */
export function undoTakesBack(id: string | null, seat: Seat, transcript: AiEntry[], log: LogEntry[], canUndo: boolean): boolean {
  if (id === null || !canUndo) return false
  const mark = entryOf(transcript, seat, id, 'ai')?.lastLog
  const newest = log.at(-1)
  return mark !== undefined && newest !== undefined && newest.seat === seat && newest.id === mark.id && newest.at === mark.at
}
