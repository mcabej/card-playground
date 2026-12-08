import { describe, expect, it } from 'vitest'
import { isRoomId, newRoomId, parseClientMessage } from './protocol.ts'

const parse = (value: unknown) => parseClientMessage(JSON.stringify(value))

describe('parseClientMessage', () => {
  it('accepts well-formed messages', () => {
    expect(parse({ type: 'hello', token: 'abc', name: 'Josh' })).toEqual({ type: 'hello', token: 'abc', name: 'Josh' })
    expect(parse({ type: 'undo' })).toEqual({ type: 'undo' })
    expect(parse({ type: 'action', action: { type: 'move', cardId: 'c1', to: 'p1.vanguard', slot: 2 } })).toEqual({
      type: 'action',
      action: { type: 'move', cardId: 'c1', to: 'p1.vanguard', slot: 2 },
    })
    expect(parse({ type: 'action', action: { type: 'setScreen', screen: 'battle' } })).toEqual({
      type: 'action',
      action: { type: 'setScreen', screen: 'battle' },
    })
    expect(parse({ type: 'action', action: { type: 'setScreenSync', sync: 'separate' } })).toEqual({
      type: 'action',
      action: { type: 'setScreenSync', sync: 'separate' },
    })
    expect(parse({ type: 'action', action: { type: 'newGame', mode: 'ownDecks', screenSync: 'separate' } })).toEqual({
      type: 'action',
      action: { type: 'newGame', mode: 'ownDecks', screenSync: 'separate' },
    })
  })

  it('drops unknown extra fields', () => {
    expect(parse({ type: 'action', action: { type: 'adjustHp', cardId: 'c1', delta: -1, sneaky: true } })).toEqual({
      type: 'action',
      action: { type: 'adjustHp', cardId: 'c1', delta: -1 },
    })
  })

  it('rejects malformed or out-of-range messages', () => {
    expect(parseClientMessage('not json')).toBeNull()
    expect(parse(['undo'])).toBeNull()
    expect(parse({ type: 'hello', token: '', name: 'x' })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'move', cardId: 'c1', to: 'p3.team' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'adjustHp', cardId: 'c1', delta: 'lots' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'adjustHp', cardId: 'c1', delta: 1e9 } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'newGame', mode: 'chaos' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'explode' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'setScreen', screen: 'lobby' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'setScreenSync', sync: 'sometimes' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'newGame', mode: 'ownDecks', screenSync: 'sometimes' } })).toBeNull()
  })
})

describe('room ids', () => {
  it('makes valid, readable ids', () => {
    for (let i = 0; i < 50; i++) {
      const id = newRoomId()
      expect(isRoomId(id)).toBe(true)
      expect(id).not.toMatch(/[01ilo]/)
    }
  })

  it('rejects odd ids', () => {
    expect(isRoomId('ab')).toBe(false)
    expect(isRoomId('ABCDEF')).toBe(false)
    expect(isRoomId('abc/../x')).toBe(false)
  })
})
