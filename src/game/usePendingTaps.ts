import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GameState } from '../../shared/game.ts'
import {
  addTap,
  flushTaps,
  hasPendingTaps,
  NO_TAPS,
  noteOther,
  settleTaps,
  shownValue,
  toggleTag,
  undoTaps,
  type TapTarget,
  type Taps,
} from './pendingTaps.ts'
import type { GameApi } from './useLocalGame.ts'

/** What the board's dispatch and Undo ask of the waiting taps. */
export interface TapControl {
  /** Before any other action is sent: waiting taps go first, so the room sees moves in the order they were made. */
  beforeAction: () => void
  /** After it: its number, or null when it wasn't sent. */
  afterAction: (id: number | null) => void
  /** Undo, minding the taps (see undoTaps). */
  undo: () => void
}

/** Quick − and + on trackers and card markers, and tag switches, for the strip and the card sheet. */
export interface PendingTaps {
  /** What a target shows: the room's value with this player's changes on top. */
  valueOf: (target: TapTarget) => number
  tap: (target: TapTarget, step: number) => void
  toggle: (target: TapTarget & { kind: 'marker' }) => void
  /** Whether there is something of this player's the room doesn't show yet: Undo has something to take back. */
  pending: boolean
  control: TapControl
}

// A pause after a tap this long sends the run; a long run still goes out every MAX_WAIT_MS, so the
// other player sees it move.
const IDLE_MS = 350
const MAX_WAIT_MS = 1000

/**
 * One place for every quick change this player makes. In a room each action is a round trip, so a
 * value shows the room's plus the changes it doesn't have yet, and taps go out in batches. The room
 * numbers its answers, so a sent change stops counting exactly when the state that has it arrives.
 * It lives on the board, not in a sheet, so taps still go out for the right card after the sheet closes.
 */
export function usePendingTaps(state: GameState, game: Pick<GameApi, 'dispatch' | 'outcomeOf' | 'undo'>): PendingTaps {
  const { dispatch: send, outcomeOf } = game
  const taps = useRef<Taps>(NO_TAPS)
  // A copy of `taps` for drawing.
  const [shown, setShown] = useState<Taps>(NO_TAPS)
  const idleTimer = useRef<number | undefined>(undefined)
  const maxTimer = useRef<number | undefined>(undefined)
  const latest = useRef({ state, game })
  useEffect(() => {
    latest.current = { state, game }
  })

  const commit = useCallback((next: Taps) => {
    if (next === taps.current) return
    taps.current = next
    setShown(next)
  }, [])

  const stopTimers = useCallback(() => {
    window.clearTimeout(idleTimer.current)
    window.clearTimeout(maxTimer.current)
    idleTimer.current = maxTimer.current = undefined
  }, [])

  // Sends the waiting taps with `send`: the dispatch of the player who tapped them (practice can switch seats).
  const flushWith = useCallback(
    (send: GameApi['dispatch']) => {
      stopTimers()
      commit(flushTaps(taps.current, latest.current.state, send))
    },
    [stopTimers, commit],
  )

  const timedFlush = useCallback(() => {
    // Held while Undo waits for the room's answer, so the taps don't reach the room before that undo.
    // The answer settles below, which starts the timer again.
    if (taps.current.undoAfter !== null) return stopTimers()
    flushWith(latest.current.game.dispatch)
  }, [stopTimers, flushWith])

  // A new state or answer: drop what the room has dealt with, send an undo that was waiting on it,
  // and send taps still waiting (after a reconnect, or after Undo's wait).
  useEffect(() => {
    const settled = settleTaps(taps.current, outcomeOf, state)
    commit(settled.taps)
    if (settled.undo) latest.current.game.undo()
    if (settled.taps.unsent.length > 0 && idleTimer.current === undefined) idleTimer.current = window.setTimeout(timedFlush, IDLE_MS)
  }, [state, outcomeOf, commit, timedFlush])

  // Taps waiting when the player changes (practice's seat switch) or the board goes away are sent as
  // the player who tapped them.
  useEffect(() => () => flushWith(send), [send, flushWith])

  useEffect(() => stopTimers, [stopTimers])

  const control = useMemo<TapControl>(
    () => ({
      beforeAction: () => flushWith(latest.current.game.dispatch),
      afterAction: (id) => commit(noteOther(taps.current, id)),
      undo: () => {
        const { game } = latest.current
        const next = undoTaps(taps.current, game.outcomeOf)
        commit(next.taps)
        if (next.taps.unsent.length === 0) stopTimers()
        if (next.undo) game.undo()
      },
    }),
    [flushWith, commit, stopTimers],
  )

  const tap = (target: TapTarget, step: number) => {
    const next = addTap(taps.current, state, target, step, outcomeOf)
    if (next === taps.current) return
    commit(next)
    window.clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(timedFlush, IDLE_MS)
    maxTimer.current ??= window.setTimeout(timedFlush, MAX_WAIT_MS)
  }

  const toggle = (target: TapTarget & { kind: 'marker' }) => {
    stopTimers()
    commit(toggleTag(taps.current, state, target, send, outcomeOf))
    // Taps that couldn't go first (no connection) wait for the next try.
    if (taps.current.unsent.length > 0) idleTimer.current = window.setTimeout(timedFlush, IDLE_MS)
  }

  return {
    valueOf: (target) => shownValue(shown, state, target, outcomeOf),
    tap,
    toggle,
    pending: hasPendingTaps(shown, outcomeOf),
    control,
  }
}
