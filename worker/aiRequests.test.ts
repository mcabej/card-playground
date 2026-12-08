import { describe, expect, it } from 'vitest'
import { createGame, type Seat } from '../shared/game.ts'
import type { AiEntry } from '../shared/protocol.ts'
import { SAMPLE_CHARACTERS } from '../shared/sampleCharacters.ts'
import { checkRequest, lastLogOf, socketsOnSeat, storedResult } from './aiRequests.ts'
import { addEntry } from './transcript.ts'

const ask = (chat: AiEntry[], seat: Seat, requestId: string) => addEntry(chat, { seat, from: 'player', text: 'Add a healer', requestId }, 1)
const reply = (chat: AiEntry[], seat: Seat, requestId: string, extra: Partial<AiEntry> = {}) =>
  addEntry(chat, { seat, from: 'ai', text: 'Added Mira.', requestId, ...extra }, 2)

describe('checkRequest', () => {
  it('runs a new id', () => {
    expect(checkRequest([], null, 'p1', 'request-1')).toEqual({ kind: 'run' })
    expect(checkRequest(reply(ask([], 'p1', 'request-1'), 'p1', 'request-1'), null, 'p1', 'request-2')).toEqual({ kind: 'run' })
  })

  it('ignores the id that is running, so a resend neither runs it again nor settles it', () => {
    const asked = ask([], 'p1', 'request-1')
    expect(checkRequest(asked, 'request-1', 'p1', 'request-1')).toEqual({ kind: 'ignore' })
    // Also from the other seat, which could copy the id it saw in the chat.
    expect(checkRequest(asked, 'request-1', 'p2', 'request-1')).toEqual({ kind: 'ignore' })
  })

  it('never runs a finished id again, and resends its stored outcome to the seat that asked', () => {
    const done = reply(ask([], 'p1', 'request-1'), 'p1', 'request-1', { changed: true, lastLog: { id: 4, at: 2 } })
    expect(checkRequest(done, null, 'p1', 'request-1')).toEqual({
      kind: 'resend',
      result: { type: 'aiResult', id: 'request-1', ok: true, reason: 'ok', message: 'Added Mira.', changes: 1 },
    })
    const failed = reply(ask([], 'p2', 'request-2'), 'p2', 'request-2', { text: 'Nothing was changed.', error: true })
    expect(checkRequest(failed, null, 'p2', 'request-2')).toEqual({
      kind: 'resend',
      result: { type: 'aiResult', id: 'request-2', ok: false, reason: 'failed', message: 'Nothing was changed.', changes: 0 },
    })
  })

  it("does not run or answer the other seat's finished id", () => {
    const done = reply(ask([], 'p1', 'request-1'), 'p1', 'request-1')
    expect(checkRequest(done, null, 'p2', 'request-1')).toEqual({ kind: 'ignore' })
  })

  it('remembers an id while its question is in the chat', () => {
    let chat = reply(ask([], 'p1', 'request-old'), 'p1', 'request-old')
    expect(checkRequest(chat, null, 'p1', 'request-old').kind).toBe('resend')
    // The chat keeps the newest 50 entries: 25 more requests push the old one out.
    for (let i = 0; i < 25; i++) chat = reply(ask(chat, 'p2', `request-${i}`), 'p2', `request-${i}`)
    expect(checkRequest(chat, null, 'p1', 'request-old')).toEqual({ kind: 'run' })
  })
})

describe('storedResult', () => {
  it('says a reply with no changes changed nothing', () => {
    const [entry] = reply([], 'p1', 'request-1')
    expect(storedResult(entry, 'request-1')).toMatchObject({ ok: true, changes: 0 })
  })
})

describe('socketsOnSeat', () => {
  it('only the sockets on the seat now, not the one that asked and moved', () => {
    const sockets = [
      { name: 'asked, then moved to p2', seat: 'p2' as Seat },
      { name: 'other tab on p1', seat: 'p1' as Seat },
      { name: 'not joined yet', seat: null },
    ]
    expect(socketsOnSeat(sockets, (socket) => socket.seat, 'p1').map((socket) => socket.name)).toEqual(['other tab on p1'])
  })
})

describe('lastLogOf', () => {
  it("is the game's newest log line", () => {
    const game = createGame(SAMPLE_CHARACTERS, { mode: 'sharedPool' }, () => 0.5)
    expect(lastLogOf(game)).toBeUndefined()
    game.log.push({ id: 7, at: 70, seat: 'p1', text: 'moved Mira' })
    expect(lastLogOf(game)).toEqual({ id: 7, at: 70 })
  })
})
