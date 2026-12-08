// The tracker strip's taps that the room doesn't show yet: what to draw, when to send, and what Undo
// does with them. Pure, so it can be tested without React or a room.

import { TRACKER_LIMITS, type Action, type Tracker, type TrackerSide } from '../../shared/game.ts'
import type { ActionOutcome } from './useLocalGame.ts'

/** A run of taps on one value, sent as one action so it is one log line and one undo step. */
export interface TapBatch {
  trackerId: string
  side: TrackerSide
  delta: number
}

export interface SentBatch extends TapBatch {
  /** The number dispatch gave it, to ask what became of it. */
  id: number
}

export interface Taps {
  /** Tapped but not sent: one batch per value, the most recently tapped last. */
  unsent: TapBatch[]
  /** Sent and not yet answered by the room, oldest first. Answered ones may linger until the next settle. */
  sent: SentBatch[]
  /** The number of this browser's latest action that wasn't taps, or 0. */
  lastOther: number
  /** A sent batch Undo is waiting on: taken back if the room says it changed the table. */
  undoAfter: number | null
}

export const NO_TAPS: Taps = { unsent: [], sent: [], lastOther: 0, undoAfter: null }

export type OutcomeOf = (id: number) => ActionOutcome

const clamp = (value: number) => Math.min(TRACKER_LIMITS.max, Math.max(TRACKER_LIMITS.min, value))
const isFor = (trackerId: string, side: TrackerSide) => (batch: TapBatch) => batch.trackerId === trackerId && batch.side === side

/** The value with only the sent batches the room hasn't answered added: each is its own action, kept within the limits. */
function afterSent(taps: Taps, tracker: Tracker, side: TrackerSide, outcomeOf: OutcomeOf) {
  let value = tracker.values[side] ?? tracker.start
  // An answered batch is in the room's value already (or never will be): only waiting ones add.
  for (const batch of taps.sent) if (isFor(tracker.id, side)(batch) && outcomeOf(batch.id) === 'waiting') value = clamp(value + batch.delta)
  return value
}

/** What a value shows: the room's, plus the taps sent but not answered, plus the taps not sent. */
export function shownValue(taps: Taps, tracker: Tracker, side: TrackerSide, outcomeOf: OutcomeOf): number {
  const unsent = taps.unsent.find(isFor(tracker.id, side))
  return clamp(afterSent(taps, tracker, side, outcomeOf) + (unsent?.delta ?? 0))
}

/** One tap of − or +. The same taps when it would go past a limit. */
export function addTap(taps: Taps, tracker: Tracker, side: TrackerSide, step: number, outcomeOf: OutcomeOf): Taps {
  const shown = shownValue(taps, tracker, side, outcomeOf)
  const next = clamp(shown + step)
  if (next === shown) return taps
  // Measured from what the room will have once the sent ones land, so the batch never needs the
  // room to clamp it, even when the other player moved the value meanwhile.
  const delta = next - afterSent(taps, tracker, side, outcomeOf)
  const others = taps.unsent.filter((batch) => !isFor(tracker.id, side)(batch))
  // Taps that cancel out are nothing to send.
  return { ...taps, unsent: delta === 0 ? others : [...others, { trackerId: tracker.id, side, delta }] }
}

/**
 * Sends the taps not sent yet, oldest first. A batch that can't be sent (no connection) stays, with
 * all after it so they keep their order, to go out on a later flush. Taps on a tracker that has gone
 * are dropped. Sending anything means Undo no longer waits: the player has moved on.
 */
export function flushTaps(taps: Taps, trackers: Tracker[], send: (action: Action) => number | null): Taps {
  const sent = [...taps.sent]
  const unsent: TapBatch[] = []
  for (const batch of taps.unsent) {
    if (!trackers.some((tracker) => tracker.id === batch.trackerId)) continue
    const id = unsent.length > 0 ? null : send({ type: 'adjustTracker', ...batch })
    if (id === null) unsent.push(batch)
    else sent.push({ ...batch, id })
  }
  if (sent.length === taps.sent.length && unsent.length === taps.unsent.length) return taps
  return { ...taps, unsent, sent, undoAfter: sent.length > taps.sent.length ? null : taps.undoAfter }
}

/** Notes another action from this browser (not taps): it is now the latest, so Undo is about it. */
export function noteOther(taps: Taps, id: number | null): Taps {
  return id === null ? taps : { ...taps, lastOther: id, undoAfter: null }
}

/**
 * Takes in the room's answers: drops answered batches (the room's value has them, or never will)
 * and taps on a tracker that has gone. `undo` says to send the undo that was waiting on a batch,
 * now known to have changed the table.
 */
export function settleTaps(taps: Taps, outcomeOf: OutcomeOf, trackers: Tracker[]): { taps: Taps; undo: boolean } {
  let undo = false
  let undoAfter = taps.undoAfter
  if (undoAfter !== null && outcomeOf(undoAfter) !== 'waiting') {
    // Unchanged: nothing of it to take back. Unknown (the connection dropped): not sure, so nothing.
    undo = outcomeOf(undoAfter) === 'changed'
    undoAfter = null
  }
  const sent = taps.sent.filter((batch) => outcomeOf(batch.id) === 'waiting')
  const unsent = taps.unsent.filter((batch) => trackers.some((tracker) => tracker.id === batch.trackerId))
  if (undoAfter === taps.undoAfter && sent.length === taps.sent.length && unsent.length === taps.unsent.length) return { taps, undo }
  return { taps: { ...taps, unsent, sent, undoAfter }, undo }
}

/**
 * What Undo does. Taps not sent are the player's latest move: the most recently tapped value's are
 * taken back here and nothing is sent. A sent batch that is the latest action and still unanswered:
 * wait for the room, since if it changed nothing an undo would take back an older move by surprise.
 * Otherwise `undo` says to send the ordinary undo.
 */
export function undoTaps(taps: Taps, outcomeOf: OutcomeOf): { taps: Taps; undo: boolean } {
  if (taps.unsent.length > 0) return { taps: { ...taps, unsent: taps.unsent.slice(0, -1) }, undo: false }
  // A second press while waiting is the same press.
  if (taps.undoAfter !== null) return { taps, undo: false }
  const last = taps.sent.at(-1)
  if (last && last.id > taps.lastOther && outcomeOf(last.id) === 'waiting') return { taps: { ...taps, undoAfter: last.id }, undo: false }
  return { taps, undo: true }
}

/** Whether there are taps the room doesn't show yet, or an Undo waiting on them. */
export function hasPendingTaps(taps: Taps, outcomeOf: OutcomeOf): boolean {
  return taps.unsent.length > 0 || taps.undoAfter !== null || taps.sent.some((batch) => outcomeOf(batch.id) === 'waiting')
}
