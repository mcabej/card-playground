import { describe, expect, it } from 'vitest'
import type { Action } from '../../shared/game.ts'
import { NO_NOTES, sendNote, settleNotes, touchNote, typeNote, type Notes } from './noteDraft.ts'
import type { ActionOutcome } from './useLocalGame.ts'

/** A dispatch that numbers what it sends, or sends nothing when `up` is false. */
function sender(up = true) {
  const sent: Action[] = []
  let last = 0
  const send = (action: Action) => {
    if (!up) return null
    sent.push(action)
    return ++last
  }
  return { sent, send }
}
const answers = (outcomes: Record<number, ActionOutcome>) => (id: number) => outcomes[id] ?? 'unknown'

const typedAndSent = (text: string) => {
  const { sent, send } = sender()
  const notes = sendNote(typeNote(NO_NOTES, 'p1', text), 'p1', send)
  return { notes, sent }
}

describe('a note being sent', () => {
  it('sends the cleaned text once and keeps it while the room has not answered', () => {
    const { notes, sent } = typedAndSent('  too   many  spaces ')
    expect(sent).toEqual([{ type: 'addNote', text: 'too many spaces' }])
    expect(notes.p1).toMatchObject({ text: '  too   many  spaces ', sending: { id: 1, text: 'too many spaces' }, problem: null })
    // No guess while waiting, however long it takes.
    expect(settleNotes(notes, answers({ 1: 'waiting' }))).toBe(notes)
    // A second press while waiting sends nothing.
    const again = sender()
    expect(sendNote(notes, 'p1', again.send)).toBe(notes)
    expect(again.sent).toEqual([])
  })

  it('clears the box once the room says the note changed the table', () => {
    const { notes } = typedAndSent('Mage too strong')
    expect(settleNotes(notes, answers({ 1: 'changed' })).p1).toEqual({ text: '', sending: null, problem: null })
  })

  it('keeps what was typed since sending, as a new note', () => {
    const { notes } = typedAndSent('Mage too strong')
    const typedOn = typeNote(notes, 'p1', 'Mage too strong, and the healer')
    expect(settleNotes(typedOn, answers({ 1: 'changed' })).p1).toEqual({ text: 'Mage too strong, and the healer', sending: null, problem: null })
  })

  it('keeps an edit made since sending, even one that cleans to the same note', () => {
    const { notes } = typedAndSent('Check turn')
    // A trailing space typed while waiting: the player is still writing.
    const typedOn = typeNote(notes, 'p1', 'Check turn ')
    expect(settleNotes(typedOn, answers({ 1: 'changed' })).p1).toEqual({ text: 'Check turn ', sending: null, problem: null })
  })

  it('keeps a box whose text was replaced with the same words since sending (select all, paste)', () => {
    const { notes } = typedAndSent('Check turn')
    const pasted = typeNote(touchNote(notes, 'p1'), 'p1', 'Check turn')
    expect(settleNotes(pasted, answers({ 1: 'changed' })).p1).toEqual({ text: 'Check turn', sending: null, problem: null })
  })

  it('keeps a box the player has started writing in without changing the text yet (an IME composition)', () => {
    const { notes } = typedAndSent('Check turn')
    expect(settleNotes(touchNote(notes, 'p1'), answers({ 1: 'changed' })).p1.text).toBe('Check turn')
  })

  it('marks only a send that is waiting: a touch before sending does not keep the box', () => {
    const { send } = sender()
    const notes = sendNote(touchNote(typeNote(NO_NOTES, 'p1', 'hello'), 'p1'), 'p1', send)
    expect(settleNotes(notes, answers({ 1: 'changed' })).p1.text).toBe('')
  })

  it('clears a box sent with extra spaces once it lands, when nothing was typed since', () => {
    const { notes } = typedAndSent('  Check   turn ')
    expect(settleNotes(notes, answers({ 1: 'changed' })).p1.text).toBe('')
  })

  it('keeps the text and says it was not sent when there is no connection', () => {
    const { send } = sender(false)
    const notes = sendNote(typeNote(NO_NOTES, 'p1', 'hello'), 'p1', send)
    expect(notes.p1).toEqual({ text: 'hello', sending: null, problem: 'notSent' })
  })

  it('keeps the text and says the table refused it', () => {
    const { notes } = typedAndSent('hello')
    expect(settleNotes(notes, answers({ 1: 'unchanged' })).p1).toEqual({ text: 'hello', sending: null, problem: 'refused' })
  })

  it('keeps the text and says it is not known whether it was saved when the connection dropped first', () => {
    const { notes } = typedAndSent('hello')
    expect(settleNotes(notes, answers({ 1: 'unknown' })).p1).toEqual({ text: 'hello', sending: null, problem: 'unknown' })
  })

  it('takes typing as the end of the last message', () => {
    const { send } = sender(false)
    const notes = sendNote(typeNote(NO_NOTES, 'p1', 'hello'), 'p1', send)
    expect(typeNote(notes, 'p1', 'hello!').p1.problem).toBeNull()
  })

  it('sends nothing for an empty note', () => {
    const { sent, send } = sender()
    const blank = typeNote(NO_NOTES, 'p1', '   ')
    expect(sendNote(blank, 'p1', send)).toBe(blank)
    expect(sent).toEqual([])
  })
})

describe('notes per seat (practice plays both)', () => {
  it("keeps each seat's draft apart and never sends one seat's draft as the other", () => {
    const { sent, send } = sender()
    let notes: Notes = typeNote(NO_NOTES, 'p1', 'from p1')
    // Switched to p2: its box is empty, and sending sends nothing of p1's.
    expect(notes.p2.text).toBe('')
    notes = sendNote(notes, 'p2', send)
    expect(sent).toEqual([])
    notes = typeNote(notes, 'p2', 'from p2')
    notes = sendNote(notes, 'p2', send)
    expect(sent).toEqual([{ type: 'addNote', text: 'from p2' }])
    expect(notes.p1).toEqual({ text: 'from p1', sending: null, problem: null })
  })

  it("settles each seat's own send", () => {
    const { send } = sender()
    let notes = sendNote(typeNote(NO_NOTES, 'p1', 'one'), 'p1', send)
    notes = sendNote(typeNote(notes, 'p2', 'two'), 'p2', send)
    const settled = settleNotes(notes, answers({ 1: 'changed', 2: 'unchanged' }))
    expect(settled.p1).toEqual({ text: '', sending: null, problem: null })
    expect(settled.p2).toEqual({ text: 'two', sending: null, problem: 'refused' })
  })
})
