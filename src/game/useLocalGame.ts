import { useCallback, useState } from 'react'
import { applyAction, createGame, type Action, type GameState, type Seat } from '../../shared/game.ts'
import { restoreSnapshot } from '../../shared/history.ts'
import type { AiEntry, ServerMessage } from '../../shared/protocol.ts'
import { SAMPLE_CHARACTERS } from '../../shared/sampleCharacters.ts'
import { useLocalScenarios, type SavedScenarios } from './savedScenarios.ts'

/** What the board needs from a game, wherever the game actually runs. */
export interface GameApi {
  state: GameState
  dispatch: (action: Action) => void
  undo: () => void
  canUndo: boolean
  /** The AI helper chat. Null where there is no room to run it (a practice game). */
  ai: AiChat | null
  /** Saved scenarios: the room's in a room, this browser's in practice. */
  scenarios: SavedScenarios
}

/** The AI helper, as the room tells this browser about it. */
export interface AiChat {
  /** False when the room has no API key or passcode set up. */
  available: boolean
  /** Who is waiting for an answer, if anyone. The room runs one request at a time. */
  thinking: Seat | null
  /** Shared by both players, oldest first. */
  transcript: AiEntry[]
  /** Whether the room's connection is up. A request sent while it is down would be lost. */
  connected: boolean
  /** The latest answer to a request from this seat: done, or what went wrong. Its id says which request. */
  lastResult: AiResult | null
  /** Sends a request with an id made by the browser. False when it could not be sent (no connection). */
  ask: (id: string, text: string, passcode: string) => boolean
}

export type AiResult = Omit<Extract<ServerMessage, { type: 'aiResult' }>, 'type'>

const MAX_UNDO = 50

/** A game that lives only in this browser tab. Replaced by a shared room in the live-sync step. */
export function useLocalGame(seat: Seat): GameApi {
  const [history, setHistory] = useState(() => ({
    present: createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, Math.random),
    past: [] as GameState[],
  }))

  const dispatch = useCallback(
    (action: Action) =>
      setHistory((history) => {
        const next = applyAction(history.present, action, { seat, random: Math.random, now: Date.now() })
        if (next === history.present) return history
        return { present: next, past: [...history.past.slice(-(MAX_UNDO - 1)), history.present] }
      }),
    [seat],
  )

  const undo = useCallback(
    () =>
      setHistory((history) =>
        history.past.length === 0
          ? history
          : { present: restoreSnapshot(history.present, history.past[history.past.length - 1]), past: history.past.slice(0, -1) },
      ),
    [],
  )

  const scenarios = useLocalScenarios(history.present, dispatch)

  return { state: history.present, dispatch, undo, canUndo: history.past.length > 0, ai: null, scenarios }
}
