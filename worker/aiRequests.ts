// Which AI requests the room runs and who hears the result. Kept apart from the room, so it can be tested without the Workers runtime.

import type { GameState, Seat } from '../shared/game.ts'
import { aiEntryReason, aiEntryText, type AiEntry, type ServerMessage } from '../shared/protocol.ts'

export type AiResultMessage = Extract<ServerMessage, { type: 'aiResult' }>

/**
 * What the room does with a request whose passcode was right, by its id. An id runs once: one the
 * chat already has (the newest MAX_TRANSCRIPT entries, so the last 25 or so requests the room took)
 * or one that is running now never runs again. A refused request is not in the chat, but nothing of
 * it ran, so its id may still run.
 * - `run`: a new id.
 * - `ignore`: the request is running (its result comes when it ends), or the id is another seat's.
 * - `resend`: this seat's request already ended: its stored outcome goes back to the socket that asked.
 */
export type RequestCheck = { kind: 'run' } | { kind: 'ignore' } | { kind: 'resend'; result: AiResultMessage }

export function checkRequest(transcript: AiEntry[], running: string | null, seat: Seat, id: string): RequestCheck {
  if (id === running) return { kind: 'ignore' }
  const entries = transcript.filter((entry) => entry.requestId === id)
  if (entries.length === 0) return { kind: 'run' }
  const reply = entries.find((entry) => entry.from === 'ai')
  if (!reply) {
    // A question with no answer that is not running: its answer was never stored (a chat from before
    // a failed save left a failed reply). Nothing changed, since changes are stored with their reply.
    const question = entries.find((entry) => entry.from === 'player')
    if (question?.seat !== seat) return { kind: 'ignore' }
    return { kind: 'resend', result: { type: 'aiResult', id, ok: false, reason: 'saveFailed', message: LOST_ANSWER, changes: 0 } }
  }
  if (reply.seat !== seat) return { kind: 'ignore' }
  return { kind: 'resend', result: storedResult(reply, id) }
}

/** What a resend hears about a question whose answer was lost. */
export const LOST_ANSWER = 'The answer to this request could not be saved, so nothing was changed. Ask again.'

/**
 * Whether a frame is this seat's own request already on its way: its passcode being checked, or
 * running. It is dropped before any reply, so the tab waiting for it is never settled by a resend.
 * Only this seat's own ids: one being checked came from this seat, and a running one is in the chat
 * both players see, so silence tells a caller nothing it could not see already. Another seat's id
 * goes through the passcode like any frame.
 */
export function inFlight(room: { checking: string | undefined; running: { seat: Seat; id: string } | null }, seat: Seat, id: string): boolean {
  return room.checking === id || (room.running?.seat === seat && room.running.id === id)
}

/**
 * A request's result again, from its reply in the chat. The number of changes is not stored, only
 * whether there were any, which is all the browser looks at.
 */
export function storedResult(reply: AiEntry, id: string): AiResultMessage {
  const reason = aiEntryReason(reply)
  return { type: 'aiResult', id, ok: reason === 'ok', reason, message: aiEntryText(reply), changes: reply.changed ? 1 : 0 }
}

/**
 * The sockets on `seat` right now. A socket that asked and has since moved to the other seat (with
 * hello) no longer hears the answer: it belongs to the player who asked, not to the socket.
 */
export function socketsOnSeat<T>(sockets: Iterable<T>, seatOf: (socket: T) => Seat | null, seat: Seat): T[] {
  return [...sockets].filter((socket) => seatOf(socket) === seat)
}

/** The newest log line of a game the AI just changed: the browser shows the Undo hint only while it is still the newest. */
export function lastLogOf(game: GameState): AiEntry['lastLog'] {
  const last = game.log.at(-1)
  return last ? { id: last.id, at: last.at } : undefined
}
