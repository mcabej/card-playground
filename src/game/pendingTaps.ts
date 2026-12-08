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
  /** The game it was tapped in. Taps don't carry over into a new game, where tracker ids live on. */
  game: number
  /** For a marker: where the card was when tapped. Taps don't follow it into a pool or deck, which wipes its markers. */
  zone?: ZoneId
}

/** Sent and not yet answered: a batch of taps, or a tag switched on or off (sent at once, never batched). */
export type SentChange = { target: TapTarget; id: number; game: number } & ({ delta: number } | { on: boolean })

/** An undo this browser sent, not answered yet. */
export interface SentUndo {
  id: number
  /** The number of the action it takes back. Missing for a bare undo (the seat's latest move). */
  of?: number
}

/** What Undo asks to send: an undo naming action `of`, or a bare one (the seat's latest move) without it. */
export interface UndoRequest {
  of?: number
}

export interface Taps {
  /** Tapped but not sent: one batch per counter, the most recently tapped last. */
  unsent: TapBatch[]
  /** Sent and not yet answered by the room, oldest first. Answered ones may linger until the next settle. */
  sent: SentChange[]
  /** The number of this browser's latest action that wasn't one of these, or 0. */
  lastOther: number
  /** Undos sent, not answered yet. */
  undos: SentUndo[]
  /** The latest action an undo named, or 0: a second press is for the move before it. */
  lastUndone: number
}

export const NO_TAPS: Taps = { unsent: [], sent: [], lastOther: 0, undos: [], lastUndone: 0 }

export type OutcomeOf = (id: number) => ActionOutcome

/** The parts of the game this reads: this seat's view, so a card hidden from it shows as hidden. */
export type TapState = Pick<GameState, 'trackers' | 'cards' | 'zones' | 'markerTypes' | 'gameNumber'>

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

/**
 * Whether waiting taps can still go out: still the game they were tapped in, the target is there,
 * and a card hasn't gone back into a pool or deck.
 */
function stillThere(state: TapState, batch: TapBatch) {
  if (batch.game !== state.gameNumber) return false
  if (roomValue(state, batch.target) === null) return false
  if (batch.target.kind !== 'marker' || !batch.zone) return true
  const zone = zoneOf(state, batch.target.cardId)
  return zone !== null && (zone === batch.zone || !isReserve(zone))
}

const unsentFor = (taps: Taps, state: TapState, target: TapTarget) =>
  taps.unsent.find((batch) => sameTarget(batch.target, target) && batch.game === state.gameNumber)

/**
 * The room's value with this browser's unanswered changes on top, as the room will apply them, each
 * within the limits. What an undo will leave is never guessed: once its change is answered, the
 * room's value shows until the undo's own answer brings the next one. (The room restores a snapshot,
 * so what it leaves depends on moves this browser may not have heard of yet.)
 */
function afterSent(taps: Taps, state: TapState, target: TapTarget, outcomeOf: OutcomeOf) {
  const waiting = (id: number) => outcomeOf(id) === 'waiting'
  let value = roomValue(state, target) ?? 0
  for (const change of taps.sent) {
    // Answered: in the room's value already, or never will be. From an older game: the room refuses it.
    if (!sameTarget(change.target, target) || !waiting(change.id) || change.game !== state.gameNumber) continue
    // Taken back by an undo that is on its way too: the two cancel out, leaving the room's value.
    if (taps.undos.some((undo) => undo.of === change.id && waiting(undo.id))) continue
    value = 'on' in change ? (change.on ? 1 : 0) : clampFor(target, value + change.delta)
  }
  return value
}

/** What a target shows: the room's value, plus the changes sent but not answered, plus the taps not sent. */
export function shownValue(taps: Taps, state: TapState, target: TapTarget, outcomeOf: OutcomeOf): number {
  return clampFor(target, afterSent(taps, state, target, outcomeOf) + (unsentFor(taps, state, target)?.delta ?? 0))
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
  // A batch from an older game is replaced, not added to.
  const old = taps.unsent.find((batch) => sameTarget(batch.target, target))
  const kept = old?.game === state.gameNumber ? old : undefined
  const others = taps.unsent.filter((batch) => batch !== old)
  const zone = target.kind === 'marker' ? (kept?.zone ?? zoneOf(state, target.cardId) ?? undefined) : undefined
  // Taps that cancel out are nothing to send.
  return { ...taps, unsent: delta === 0 ? others : [...others, { target, delta, game: state.gameNumber, ...(zone ? { zone } : {}) }] }
}

/**
 * A tracker batch names its game, so one already on the way when the other player starts a new game
 * is refused there instead of changing the new game's value. A card's id is never reused by a later
 * game, so a marker batch needs no number.
 */
const batchAction = ({ target, delta, game }: TapBatch): Action =>
  target.kind === 'tracker'
    ? { type: 'adjustTracker', trackerId: target.trackerId, side: target.side, delta, gameNumber: game }
    : { type: 'adjustMarker', cardId: target.cardId, markerId: target.markerId, delta }

/**
 * Sends the taps not sent yet, oldest first. A batch that can't be sent (no connection) stays, with
 * all after it so they keep their order, to go out on a later flush. Taps on something that has gone,
 * or from an older game, are dropped.
 */
export function flushTaps(taps: Taps, state: TapState, send: (action: Action) => number | null): Taps {
  const sent = [...taps.sent]
  const unsent: TapBatch[] = []
  for (const batch of taps.unsent) {
    if (!stillThere(state, batch)) continue
    const id = unsent.length > 0 ? null : send(batchAction(batch))
    if (id === null) unsent.push(batch)
    else sent.push({ target: batch.target, delta: batch.delta, game: batch.game, id })
  }
  if (sent.length === taps.sent.length && unsent.length === taps.unsent.length) return taps
  return { ...taps, unsent, sent }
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
  return { ...flushed, sent: [...flushed.sent, { target, on, game: state.gameNumber, id }] }
}

/** Notes another action from this browser: it is now the latest, so Undo is about it. */
export function noteOther(taps: Taps, id: number | null): Taps {
  return id === null ? taps : { ...taps, lastOther: id }
}

/**
 * Takes in the room's answers: drops answered changes and undos (the room's value has them, or never
 * will) and taps on something that has gone or from an older game.
 */
export function settleTaps(taps: Taps, outcomeOf: OutcomeOf, state: TapState): Taps {
  const waiting = ({ id }: { id: number }) => outcomeOf(id) === 'waiting'
  const sent = taps.sent.filter(waiting)
  const undos = taps.undos.filter(waiting)
  const unsent = taps.unsent.filter((batch) => stillThere(state, batch))
  if (sent.length === taps.sent.length && undos.length === taps.undos.length && unsent.length === taps.unsent.length) return taps
  return { ...taps, unsent, sent, undos }
}

/**
 * What an Undo press would do now:
 * - `taps`: take back taps not sent yet, here, sending nothing;
 * - `named`: send an undo naming this browser's latest action, which the room hasn't answered;
 * - `held`: nothing, as an undo of this browser's is still on its way;
 * - `bare`: send the ordinary undo, of the seat's latest move.
 */
export type UndoKind = 'taps' | 'named' | 'held' | 'bare'

function undoKind(taps: Taps, outcomeOf: OutcomeOf): { kind: UndoKind; latest: number } {
  if (taps.unsent.length > 0) return { kind: 'taps', latest: 0 }
  const latest = Math.max(taps.sent.at(-1)?.id ?? 0, taps.lastOther)
  if (latest > taps.lastUndone && outcomeOf(latest) === 'waiting') return { kind: 'named', latest }
  // One undo at a time: a bare one sent now would take whatever is on top when it lands, which may
  // be the very move that made the first one refused (another tab's), or an older move by surprise.
  if (taps.undos.some((undo) => outcomeOf(undo.id) === 'waiting')) return { kind: 'held', latest }
  return { kind: 'bare', latest }
}

/**
 * What Undo does. Taps not sent are the player's latest move: the most recently tapped counter's are
 * taken back here and nothing is sent. When this browser's latest action is still on its way, the
 * undo names it, so the room takes back exactly that action or nothing: never a move made meanwhile
 * by another tab on this seat, and never an older move when that action changed nothing. While an
 * undo of this browser's is on its way, a further press does nothing. Otherwise `undo` is the
 * ordinary, bare undo.
 */
export function undoTaps(taps: Taps, outcomeOf: OutcomeOf): { taps: Taps; undo: UndoRequest | null } {
  const { kind, latest } = undoKind(taps, outcomeOf)
  if (kind === 'taps') return { taps: { ...taps, unsent: taps.unsent.slice(0, -1) }, undo: null }
  if (kind === 'named') return { taps, undo: { of: latest } }
  if (kind === 'held') return { taps, undo: null }
  return { taps, undo: {} }
}

/**
 * Whether Undo should be enabled: there are taps to take back, an action of this browser's to name,
 * or (for the ordinary undo) the room says this seat has a move to take back. Not while an undo of
 * this browser's is on its way.
 */
export function canUndoNow(taps: Taps, outcomeOf: OutcomeOf, roomCanUndo: boolean): boolean {
  const { kind } = undoKind(taps, outcomeOf)
  return kind === 'taps' || kind === 'named' || (kind === 'bare' && roomCanUndo)
}

/** Notes an undo sent as `id` (null when it couldn't be sent): it counts until the room answers it. */
export function noteUndo(taps: Taps, id: number | null, undo: UndoRequest): Taps {
  if (id === null) return taps
  return {
    ...taps,
    lastUndone: undo.of ?? taps.lastUndone,
    undos: [...taps.undos, { id, ...(undo.of !== undefined ? { of: undo.of } : {}) }],
  }
}

/** Whether there are changes or undos the room doesn't show yet. */
export function hasPendingTaps(taps: Taps, outcomeOf: OutcomeOf): boolean {
  const waiting = ({ id }: { id: number }) => outcomeOf(id) === 'waiting'
  return taps.unsent.length > 0 || taps.sent.some(waiting) || taps.undos.some(waiting)
}
