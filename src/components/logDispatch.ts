import { createContext, useState } from 'react'
import type { Action, Seat } from '../../shared/game.ts'
import { NO_NOTES, sendNote, settleNotes, touchNote, typeNote, type SeatNote } from '../game/noteDraft.ts'
import type { ActionOutcome } from '../game/useLocalGame.ts'

/** The note box of the seat being played: its draft, and what became of the note it sent. */
export interface LogNotes {
  note: SeatNote
  type: (text: string) => void
  /** The player is at work in the box without a change of text yet (a paste, a composition starting). */
  touch: () => void
  send: () => void
}

/**
 * How the game log writes notes. A context rather than a prop, so the screens that show the log need
 * not pass it down: the board provides it once. Without it the log is read-only.
 */
export const LogDispatchContext = createContext<LogNotes | null>(null)

/**
 * The note boxes' state, held by the board rather than the log, so it outlives the switch between the
 * draft and the battle screen. `dispatch` must send as `seat`.
 */
export function useLogNotes(seat: Seat, dispatch: (action: Action) => number | null, outcomeOf: (id: number) => ActionOutcome): LogNotes {
  const [notes, setNotes] = useState(NO_NOTES)
  const settled = settleNotes(notes, outcomeOf)
  if (settled !== notes) setNotes(settled)
  return {
    note: settled[seat],
    type: (text) => setNotes((notes) => typeNote(notes, seat, text)),
    touch: () => setNotes((notes) => touchNote(notes, seat)),
    // Not in an updater: React may run one twice, which would send the note twice.
    send: () => {
      const next = sendNote(settled, seat, dispatch)
      if (next !== settled) setNotes(next)
    },
  }
}
