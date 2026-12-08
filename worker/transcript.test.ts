import { describe, expect, it } from 'vitest'
import { MAX_TRANSCRIPT } from '../shared/aiHelper.ts'
import type { AiEntry } from '../shared/protocol.ts'
import { checkRequest } from './aiRequests.ts'
import { addEntry, loadTranscript, withReply } from './transcript.ts'

describe('addEntry', () => {
  it('numbers entries, keeps the request id and only the newest MAX_TRANSCRIPT', () => {
    let chat: AiEntry[] = []
    for (let i = 0; i < MAX_TRANSCRIPT + 2; i++) chat = addEntry(chat, { seat: 'p1', from: 'player', text: `ask ${i}`, requestId: `request-${i}` }, 5)
    expect(chat).toHaveLength(MAX_TRANSCRIPT)
    expect(chat.at(-1)).toEqual({ id: MAX_TRANSCRIPT + 2, at: 5, seat: 'p1', from: 'player', text: `ask ${MAX_TRANSCRIPT + 1}`, requestId: `request-${MAX_TRANSCRIPT + 1}` })
  })
})

describe('withReply', () => {
  const asked = addEntry([], { seat: 'p1', from: 'player', text: 'Add a healer', requestId: 'request-1' }, 1)
  const answer = { seat: 'p1' as const, from: 'ai' as const, text: 'Added Mira.', requestId: 'request-1' }

  it('adds the reply when it is stored', () => {
    expect(withReply(asked, answer, () => true, 2)).toEqual({ saved: true, transcript: addEntry(asked, answer, 2) })
  })

  it('leaves no question unanswered when storing the reply fails: a failed reply takes its place, in memory', () => {
    const { saved, transcript } = withReply(asked, answer, () => false, 2)
    expect(saved).toBe(false)
    expect(transcript.at(-1)).toMatchObject({ seat: 'p1', from: 'ai', requestId: 'request-1', error: true, saveFailed: true })
    // A resend gets a real answer, not silence.
    expect(checkRequest(transcript, null, 'p1', 'request-1')).toMatchObject({ kind: 'resend', result: { ok: false, reason: 'saveFailed' } })
    // Also once another request has finished and stored the chat with it.
    const later = addEntry(addEntry(transcript, { seat: 'p2', from: 'player', text: 'Rename', requestId: 'request-2' }, 3), { ...answer, seat: 'p2', requestId: 'request-2' }, 4)
    expect(checkRequest(later, null, 'p1', 'request-1')).toMatchObject({ kind: 'resend', result: { reason: 'saveFailed' } })
  })

  it('keeps the note on changes not made apart from the reply, and loads a chat stored before it had one', () => {
    const note = { ...answer, notMade: 'Made 1 change. 1 could not be made.', changed: true as const }
    expect(withReply(asked, note, () => true, 2).transcript.at(-1)).toMatchObject({ text: 'Added Mira.', notMade: 'Made 1 change. 1 could not be made.' })
    const old = addEntry(asked, { ...answer, text: 'Added Mira.\n\nMade 1 change. 1 could not be made.' }, 2)
    expect(loadTranscript(old)).toEqual(old)
  })
})

describe('loadTranscript', () => {
  it('answers a question the room restarted on, with its request id', () => {
    const stored: AiEntry[] = [{ id: 1, at: 0, seat: 'p2', from: 'player', text: 'Add a healer', requestId: 'abcdef123456' }]
    expect(loadTranscript(stored, 9).at(-1)).toEqual({
      id: 2,
      at: 9,
      seat: 'p2',
      from: 'ai',
      text: 'The AI helper was interrupted, so nothing was changed. Ask again.',
      error: true,
      requestId: 'abcdef123456',
    })
  })

  it('loads a chat stored before requests had ids', () => {
    const answered: AiEntry[] = [
      { id: 1, at: 0, seat: 'p1', from: 'player', text: 'Add a healer' },
      { id: 2, at: 0, seat: 'p1', from: 'ai', text: 'Added Mira.' },
    ]
    expect(loadTranscript(answered)).toBe(answered)
    const open = loadTranscript([answered[0]], 3)
    expect(open.at(-1)).toMatchObject({ id: 2, from: 'ai', error: true })
    expect(open.at(-1)).not.toHaveProperty('requestId')
  })

  it('starts empty with nothing stored', () => {
    expect(loadTranscript(undefined)).toEqual([])
  })
})
