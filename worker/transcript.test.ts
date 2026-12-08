import { describe, expect, it } from 'vitest'
import { MAX_TRANSCRIPT } from '../shared/aiHelper.ts'
import type { AiEntry } from '../shared/protocol.ts'
import { addEntry, loadTranscript } from './transcript.ts'

describe('addEntry', () => {
  it('numbers entries, keeps the request id and only the newest MAX_TRANSCRIPT', () => {
    let chat: AiEntry[] = []
    for (let i = 0; i < MAX_TRANSCRIPT + 2; i++) chat = addEntry(chat, { seat: 'p1', from: 'player', text: `ask ${i}`, requestId: `request-${i}` }, 5)
    expect(chat).toHaveLength(MAX_TRANSCRIPT)
    expect(chat.at(-1)).toEqual({ id: MAX_TRANSCRIPT + 2, at: 5, seat: 'p1', from: 'player', text: `ask ${MAX_TRANSCRIPT + 1}`, requestId: `request-${MAX_TRANSCRIPT + 1}` })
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
