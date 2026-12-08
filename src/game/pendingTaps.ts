// This player's quick changes that the room doesn't show yet: taps on trackers and on card markers.
// What to draw, when to send, and what Undo does with them. Pure, so it can be tested without React
// or a room.

import {
  MARKER_LIMITS,
  TRACKER_LIMITS,
  trackerSides,
  zoneKind,
  type Action,
  type GameState,
  type TrackerSide,
  type ZoneId,
} from '../../shared/game.ts'
import type { ActionOutcome } from './useLocalGame.ts'

/** What a tap changes: one value of a tracker, or one marker on a card. */
export type TapTarget = { kind: 'tracker'; trackerId: string; side: TrackerSide } | { kind: 'marker'; cardId: string; markerId: string }

/** A run of − and + taps on one counter, sent as one action so it is one log line and one undo step. */
export interface TapBatch {
  target: TapTarget
  delta: number
  /** For a marker: where the card was when tapped. Taps don't follow it into a pool or deck, which wipes its markers. */
  zone?: ZoneId
}

/** Sent and not yet answered: a batch of taps, or a tag switched on or off (sent at once, never batched). */
export type SentChange = { target: TapTarget; id: number } & ({ delta: number } | { on: boolean })

export interface Taps {
  /** Tapped but not sent: one batch per counter, the most recently tapped last. */
  unsent: TapBatch[]
  /** Sent and not yet answered by the room, oldest first. Answered ones may linger until the next settle. */
  sent: SentChange[]
  /** The number of this browser's latest action that wasn't one of these, or 0. */
  lastOther: number
  /** A sent change Undo is waiting on: taken back if the room says it changed the table. */
  undoAfter: number | null
}

export const NO_TAPS: Taps = { unsent: [], sent: [], lastOther: 0, undoAfter: null }

export type OutcomeOf = (id: number) => ActionOutcome

/** The parts of the game this reads: this seat's view, so a card hidden from it shows as hidden. */
export type TapState = Pick<GameState, 'trackers' | 'cards' | 'zones' | 'markerTypes'>

export const sameTarget = (a: TapTarget, b: TapTarget) =>
  a.kind === 'tracker'
    ? b.kind === 'tracker' && a.trackerId === b.trackerId && a.side === b.side
    : b.kind === 'marker' && a.cardId === b.cardId && a.markerId === b.markerId

const limitsOf = (target: TapTarget) => (target.kind === 'tracker' ? TRACKER_LIMITS : { min: 0, max: MARKER_LIMITS.max })
const clampFor = (target: TapTarget, value: number) => {
  const { min, max } = limitsOf(target)
  return Math.min(max, Math.max(min, value))
}

const zoneOf = (state: TapState, cardId: string) =>
  (Object.keys(state.zones) as ZoneId[]).find((zone) => state.zones[zone].includes(cardId)) ?? null
const isReserve = (zone: ZoneId) => zone === 'pool' || zoneKind(zone) === 'deck'

/**
 * The room's value of a target, or null when it can't be changed any more: the tracker or marker
 * type is gone, or the card is gone or hidden from this player (the room would refuse it, and a
 * log line would name the card).
 */
export function roomValue(state: TapState, target: TapTarget): number | null {
  if (target.kind === 'tracker') {
    const tracker = state.trackers.find((t) => t.id === target.trackerId)
    if (!tracker || !trackerSides(tracker.scope).includes(target.side)) return null
    return tracker.values[target.side] ?? tracker.start
  }
  const card = state.cards[target.cardId]
  if (!card || card.hidden || !state.markerTypes.some((type) => type.id === target.markerId)) return null
  return card.markers?.[target.markerId] ?? 0
}

/** Whether waiting taps can still go out: the target is there, and a card hasn't gone back into a pool or deck. */
function stillThere(state: TapState, batch: TapBatch) {
  if (roomValue(state, batch.target) === null) return false
  if (batch.target.kind !== 'marker' || !batch.zone) return true
  const zone = zoneOf(state, batch.target.cardId)
  return zone !== null && (zone === batch.zone || !isReserve(zone))
}

/** The room's value with the changes sent and not answered on top, as the room will apply them, each within the limits. */
function afterSent(taps: Taps, state: TapState, target: TapTarget, outcomeOf: OutcomeOf) {
  let value = roomValue(state, target) ?? 0
  // An answered change is in the room's value already (or never will be): only waiting ones count.
  for (const change of taps.sent) {
    if (!sameTarget(change.target, target) || outcomeOf(change.id) !== 'waiting') continue
    value = 'on' in change ? (change.on ? 1 : 0) : clampFor(target, value + change.delta)
  }
  return value
}

/** What a target shows: the room's value, plus the changes sent but not answered, plus the taps not sent. */
export function shownValue(taps: Taps, state: TapState, target: TapTarget, outcomeOf: OutcomeOf): number {
  const unsent = taps.unsent.find((batch) => sameTarget(batch.target, target))
  return clampFor(target, afterSent(taps, state, target, outcomeOf) + (unsent?.delta ?? 0))
}

/** One tap of − or + on a counter. The same taps when it would go past a limit or the target is gone. */
export function addTap(taps: Taps, state: TapState, target: TapTarget, step: number, outcomeOf: OutcomeOf): Taps {
  if (roomValue(state, target) === null) return taps
  const shown = shownValue(taps, state, target, outcomeOf)
  const next = clampFor(target, shown + step)
  if (next === shown) return taps
  // Measured from what the room will have once the sent ones land, so the batch never needs the
  // room to clamp it, even when the other player moved the value meanwhile.
  const delta = next - afterSent(taps, state, target, outcomeOf)
  const old = taps.unsent.find((batch) => sameTarget(batch.target, target))
  const others = taps.unsent.filter((batch) => batch !== old)
  const zone = target.kind === 'marker' ? (old?.zone ?? zoneOf(state, target.cardId) ?? undefined) : undefined
  // Taps that cancel out are nothing to send.
  return { ...taps, unsent: delta === 0 ? others : [...others, { target, delta, ...(zone ? { zone } : {}) }] }
}

const batchAction = ({ target, delta }: TapBatch): Action =>
  target.kind === 'tracker'
    ? { type: 'adjustTracker', trackerId: target.trackerId, side: target.side, delta }
    : { type: 'adjustMarker', cardId: target.cardId, markerId: target.markerId, delta }

/**
 * Sends the taps not sent yet, oldest first. A batch that can't be sent (no connection) stays, with
 * all after it so they keep their order, to go out on a later flush. Taps on something that has gone
 * are dropped. Sending anything means Undo no longer waits: the player has moved on.
 */
export function flushTaps(taps: Taps, state: TapState, send: (action: Action) => number | null): Taps {
  const sent = [...taps.sent]
  const unsent: TapBatch[] = []
  for (const batch of taps.unsent) {
    if (!stillThere(state, batch)) continue
    const id = unsent.length > 0 ? null : send(batchAction(batch))
    if (id === null) unsent.push(batch)
    else sent.push({ target: batch.target, delta: batch.delta, id })
  }
  if (sent.length === taps.sent.length && unsent.length === taps.unsent.length) return taps
  return { ...taps, unsent, sent, undoAfter: sent.length > taps.sent.length ? null : taps.undoAfter }
}

/**
 * Switches a tag marker to the other of what it shows. Not batched: each switch goes at once as its
 * own action, saying on or off rather than "flip", so a switch the other player made meanwhile can't
 * turn it the wrong way. Waiting taps go first. Unchanged when it can't be sent.
 */
export function toggleTag(taps: Taps, state: TapState, target: TapTarget & { kind: 'marker' }, send: (action: Action) => number | null, outcomeOf: OutcomeOf): Taps {
  if (roomValue(state, target) === null) return taps
  const flushed = flushTaps(taps, state, send)
  const on = shownValue(flushed, state, target, outcomeOf) === 0
  const id = flushed.unsent.length > 0 ? null : send({ type: 'setTag', cardId: target.cardId, markerId: target.markerId, on })
  if (id === null) return flushed
  return { ...flushed, sent: [...flushed.sent, { target, on, id }], undoAfter: null }
}

/** Notes another action from this browser: it is now the latest, so Undo is about it. */
export function noteOther(taps: Taps, id: number | null): Taps {
  return id === null ? taps : { ...taps, lastOther: id, undoAfter: null }
}

/**
 * Takes in the room's answers: drops answered changes (the room's value has them, or never will) and
 * taps on something that has gone. `undo` says to send the undo that was waiting on a change, now
 * known to have changed the table.
 */
export function settleTaps(taps: Taps, outcomeOf: OutcomeOf, state: TapState): { taps: Taps; undo: boolean } {
  let undo = false
  let undoAfter = taps.undoAfter
  if (undoAfter !== null && outcomeOf(undoAfter) !== 'waiting') {
    // Unchanged: nothing of it to take back. Unknown (the connection dropped): not sure, so nothing.
    undo = outcomeOf(undoAfter) === 'changed'
    undoAfter = null
  }
  const sent = taps.sent.filter((change) => outcomeOf(change.id) === 'waiting')
  const unsent = taps.unsent.filter((batch) => stillThere(state, batch))
  if (undoAfter === taps.undoAfter && sent.length === taps.sent.length && unsent.length === taps.unsent.length) return { taps, undo }
  return { taps: { ...taps, unsent, sent, undoAfter }, undo }
}

/**
 * What Undo does. Taps not sent are the player's latest move: the most recently tapped counter's are
 * taken back here and nothing is sent. A sent change that is the latest action and still unanswered:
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

/** Whether there are changes the room doesn't show yet, or an Undo waiting on them. */
export function hasPendingTaps(taps: Taps, outcomeOf: OutcomeOf): boolean {
  return taps.unsent.length > 0 || taps.undoAfter !== null || taps.sent.some((change) => outcomeOf(change.id) === 'waiting')
}
