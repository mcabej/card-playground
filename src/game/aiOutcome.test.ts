import { describe, expect, it } from 'vitest'
import type { LogEntry } from '../../shared/game.ts'
import type { AiEntry } from '../../shared/protocol.ts'
import { outcomeOf, undoTakesBack } from './aiOutcome.ts'

const question: AiEntry = { id: 1, at: 0, seat: 'p1', from: 'player', text: 'Add a healer', requestId: 'request-1' }
const reply: AiEntry = { id: 2, at: 0, seat: 'p1', from: 'ai', text: 'Added Mira.', requestId: 'request-1', changed: true, lastLog: { id: 8, at: 800 } }
const aiLog: LogEntry[] = [
  { id: 7, at: 800, seat: 'p1', text: 'asked the AI: "Add a healer"' },
  { id: 8, at: 800, seat: 'p1', text: 'added Mira to the pool' },
]

describe('outcomeOf', () => {
  it('settles from its own result, or from its reply in the chat when the result was lost', () => {
    const result = { id: 'request-1', ok: true, reason: 'ok' as const, message: 'Done.', changes: 2 }
    expect(outcomeOf('request-1', 'p1', [question], result)).toMatchObject({ ok: true, changed: true, inChat: false })
    expect(outcomeOf('request-1', 'p1', [question, reply], null)).toMatchObject({ ok: true, changed: true, inChat: true })
    expect(outcomeOf('request-1', 'p1', [question], null)).toBeNull()
    expect(outcomeOf('request-1', 'p1', [question], { ...result, id: 'request-2' })).toBeNull()
  })

  it('settles from the reply as the chat shows it, and keeps a failed save as saveFailed', () => {
    const noted: AiEntry = { ...reply, notMade: 'Made 1 change. 1 could not be made.' }
    expect(outcomeOf('request-1', 'p1', [question, noted], null)).toMatchObject({ message: 'Added Mira.\n\nMade 1 change. 1 could not be made.' })
    const lost: AiEntry = { id: 2, at: 0, seat: 'p1', from: 'ai', text: 'Saving went wrong.', requestId: 'request-1', error: true, saveFailed: true }
    expect(outcomeOf('request-1', 'p1', [question, lost], null)).toMatchObject({ ok: false, reason: 'saveFailed', inChat: true })
  })

  it("ignores a reply with the id on the other seat: it is that seat's", () => {
    expect(outcomeOf('request-1', 'p2', [question, reply], null)).toBeNull()
  })
})

describe('undoTakesBack', () => {
  it("is true while the request's changes are the newest thing in the game and this player can undo", () => {
    expect(undoTakesBack('request-1', 'p1', [question, reply], aiLog, true)).toBe(true)
  })

  it('is false once the same player did something else, as from another tab', () => {
    const moved = [...aiLog, { id: 9, at: 900, seat: 'p1' as const, text: 'moved Mira to Vanguard slot 1' }]
    expect(undoTakesBack('request-1', 'p1', [question, reply], moved, true)).toBe(false)
  })

  it('is false when a later tap merged into the last line the AI wrote', () => {
    const merged = [aiLog[0], { ...aiLog[1], at: 950 }]
    expect(undoTakesBack('request-1', 'p1', [question, reply], merged, true)).toBe(false)
  })

  it('is false after Undo, or when Undo is not this player’s', () => {
    expect(undoTakesBack('request-1', 'p1', [question, reply], aiLog.slice(0, 0), true)).toBe(false)
    expect(undoTakesBack('request-1', 'p1', [question, reply], aiLog, false)).toBe(false)
  })

  it('is false when in doubt: no request, a reply with no log line stored, or another seat', () => {
    expect(undoTakesBack(null, 'p1', [question, reply], aiLog, true)).toBe(false)
    const { lastLog: _lastLog, ...old } = reply
    expect(undoTakesBack('request-1', 'p1', [question, old], aiLog, true)).toBe(false)
    expect(undoTakesBack('request-1', 'p2', [question, reply], aiLog, true)).toBe(false)
  })
})
