// The game log's note box: what each seat has typed and what became of the note it sent. Pure, so it
// can be tested without React or a room, and kept above the draft and battle screens, so switching
// screens loses nothing.

import { cleanNote, SEATS, type Action, type Seat } from '../../shared/game.ts'
import type { ActionOutcome } from './useLocalGame.ts'

/** Why the box still holds a note the player sent. */
export type NoteProblem =
  /** No connection: nothing was sent. */
  | 'notSent'
  /** The room answered that it changed nothing. */
  | 'refused'
  /** The connection dropped before the room answered: it may or may not be in the log. */
  | 'unknown'

export interface SeatNote {
  text: string
  /**
   * The note sent and not answered yet: the number dispatch gave it, its words as sent, and the box
   * exactly as it was then, to tell whether the player has typed since.
   */
  sending: { id: number; text: string; typed: string } | null
  problem: NoteProblem | null
}

/** One per seat: practice mode plays both in one browser, and a draft must stay with who typed it. */
export type Notes = Record<Seat, SeatNote>

const EMPTY: SeatNote = { text: '', sending: null, problem: null }
export const NO_NOTES: Notes = { p1: EMPTY, p2: EMPTY }

/** The box's text changed. Typing on means the player has read the last message. */
export function typeNote(notes: Notes, seat: Seat, text: string): Notes {
  return { ...notes, [seat]: { ...notes[seat], text, problem: null } }
}

/** Sends `seat`'s note with `send`, which must send as that seat. Nothing while one is on its way. */
export function sendNote(notes: Notes, seat: Seat, send: (action: Action) => number | null): Notes {
  const note = notes[seat]
  const text = cleanNote(note.text)
  if (!text || note.sending) return notes
  const id = send({ type: 'addNote', text })
  if (id === null) return { ...notes, [seat]: { ...note, problem: 'notSent' } }
  return { ...notes, [seat]: { ...note, sending: { id, text, typed: note.text }, problem: null } }
}

/**
 * Takes in the room's answers. Only the answer to the note's own number counts, never a log line
 * that looks like it: the other player's undo, or another tab on this seat, can't fool it. Returns
 * the same notes when nothing changed, so a render can call it freely.
 */
export function settleNotes(notes: Notes, outcomeOf: (id: number) => ActionOutcome): Notes {
  let next = notes
  for (const seat of SEATS) {
    const note = notes[seat]
    if (!note.sending) continue
    const outcome = outcomeOf(note.sending.id)
    if (outcome === 'waiting') continue
    // Any edit since sending stays, even a space that cleans away: the player may be mid-word.
    const text = outcome === 'changed' && note.text === note.sending.typed ? '' : note.text
    const problem = outcome === 'changed' ? null : outcome === 'unchanged' ? 'refused' : 'unknown'
    next = { ...next, [seat]: { text, sending: null, problem } }
  }
  return next
}
