import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GameState } from '../../shared/game.ts'
import {
  addTap,
  flushTaps,
  NO_TAPS,
  noteOther,
  noteUndo,
  settleTaps,
  shownValue,
  toggleTag,
  undoAvailability,
  undoTaps,
  type TapTarget,
  type Taps,
} from './pendingTaps.ts'
import type { SavedScenarios } from './savedScenarios.ts'
import type { AiChat, GameApi } from './useLocalGame.ts'

/** What the board's dispatch and Undo ask of the waiting taps. */
export interface TapControl {
  /** Before any other action is sent: waiting taps go first, so the room sees moves in the order they were made. */
  beforeAction: () => void
  /** After it: its number, or null when it wasn't sent. */
  afterAction: (id: number | null) => void
  /** Undo, minding the taps (see undoTaps). */
  undo: () => void
}

/**
 * The AI helper, sending waiting taps before each request. It reaches the room by its own path, so
 * without this a request could land before taps made before it.
 */
export function aiAfterTaps(ai: AiChat | null, control: TapControl): AiChat | null {
  if (!ai) return null
  return {
    ...ai,
    ask: (id, text, passcode) => {
      control.beforeAction()
      return ai.ask(id, text, passcode)
    },
  }
}

/**
 * Saved scenarios, sending waiting taps before a save (so the saved table has them) and before a
 * load (so they don't land on the loaded table). A file load is a numbered move: Undo is about it next.
 */
export function scenariosAfterTaps(scenarios: SavedScenarios, control: TapControl): SavedScenarios {
  return {
    ...scenarios,
    save: (name) => {
      control.beforeAction()
      return scenarios.save(name)
    },
    load: (id, name) => {
      control.beforeAction()
      return scenarios.load(id, name)
    },
    loadFile: (scenario) => {
      control.beforeAction()
      const id = scenarios.loadFile(scenario)
      control.afterAction(id)
      return id
    },
  }
}

/** Quick − and + on trackers and card markers, and tag switches, for the strip and the card sheet. */
export interface PendingTaps {
  /** What a target shows: the room's value with this player's changes on top. */
  valueOf: (target: TapTarget) => number
  tap: (target: TapTarget, step: number) => void
  toggle: (target: TapTarget & { kind: 'marker' }) => void
  /** Whether Undo has something to do now, including this player's waiting taps and actions. */
  canUndo: boolean
  /** Whether Undo will take back the latest acknowledged move. */
  canUndoRoomMove: boolean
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
export function usePendingTaps(state: GameState, game: Pick<GameApi, 'dispatch' | 'outcomeOf' | 'undo' | 'canUndo'>): PendingTaps {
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

  const timedFlush = useCallback(() => flushWith(latest.current.game.dispatch), [flushWith])

  // A new state or answer: drop what the room has dealt with, and send taps still waiting (after a reconnect).
  useEffect(() => {
    const settled = settleTaps(taps.current, outcomeOf, state)
    commit(settled)
    if (settled.unsent.length > 0 && idleTimer.current === undefined) idleTimer.current = window.setTimeout(timedFlush, IDLE_MS)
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
        // Sent at once, naming the action when it is still on its way, so later moves never cancel it.
        if (next.undo) commit(noteUndo(taps.current, game.undo(next.undo.of), next.undo))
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
    ...undoAvailability(shown, outcomeOf, game.canUndo),
    control,
  }
}
