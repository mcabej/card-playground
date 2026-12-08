import { useCallback, useState } from 'react'
import { applyAction, createGame, type Action, type GameState, type Seat } from '../../shared/game.ts'
import { SAMPLE_CHARACTERS } from '../../shared/sampleCharacters.ts'

/** What the board needs from a game, wherever the game actually runs. */
export interface GameApi {
  state: GameState
  dispatch: (action: Action) => void
  undo: () => void
  canUndo: boolean
}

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
          : { present: history.past[history.past.length - 1], past: history.past.slice(0, -1) },
      ),
    [],
  )

  return { state: history.present, dispatch, undo, canUndo: history.past.length > 0 }
}
