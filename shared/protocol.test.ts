import { describe, expect, it } from 'vitest'
import { isActionSeq, isAiRequestId, isRoomId, MAX_AI_PASSCODE, MAX_AI_TEXT, MAX_MESSAGE_LENGTH, newAiRequestId, newRoomId, parseClientMessage } from './protocol.ts'
import { aiEntryText, MAX_AI_RESULT_MESSAGE, parseAiResult } from './protocol.ts'
import { isTabId, newTabId, seqOfUnreadable } from './protocol.ts'
import { CHARACTER_LIMITS, LAYOUT_LIMITS, MARKER_LIMITS, MAX_CHARACTERS, MAX_DICE, MAX_RESULTS, MAX_TURN, NOTE_MAX, PLAYER_NAME_MAX, TRACKER_LIMITS, seenResults, type GameResult } from './game.ts'

import { createGame } from './game.ts'
import { SAMPLE_CHARACTERS } from './sampleCharacters.ts'
import { scenarioFromState } from './scenario.ts'
import { MAX_SENT_SCENARIO_NAME } from './savedScenarios.ts'

const parse = (value: unknown) => parseClientMessage(JSON.stringify(value))

describe('parseClientMessage', () => {
  it('accepts a request to the AI helper, trimmed, and rejects a bad one', () => {
    const id = 'req_0123-abcDEF'
    expect(parse({ type: 'askAi', id, text: ' Add a healer ', passcode: 'pass', extra: 1 })).toEqual({ type: 'askAi', id, text: 'Add a healer', passcode: 'pass' })
    expect(parse({ type: 'askAi', id, text: 'x'.repeat(MAX_AI_TEXT), passcode: 'pass' })).not.toBeNull()
    expect(parse({ type: 'askAi', id, text: 'x'.repeat(MAX_AI_TEXT + 1), passcode: 'pass' })).toBeNull()
    expect(parse({ type: 'askAi', id, text: '   ', passcode: 'pass' })).toBeNull()
    expect(parse({ type: 'askAi', id, text: 7, passcode: 'pass' })).toBeNull()
    expect(parse({ type: 'askAi', id, text: 'Add a healer' })).toBeNull()
    expect(parse({ type: 'askAi', id, text: 'Add a healer', passcode: '' })).toBeNull()
    expect(parse({ type: 'askAi', id, text: 'Add a healer', passcode: 'x'.repeat(MAX_AI_PASSCODE + 1) })).toBeNull()
  })

  it('needs a well-formed request id on a request to the AI helper', () => {
    const ask = (id: unknown) => parse({ type: 'askAi', id, text: 'Add a healer', passcode: 'pass' })
    expect(ask(newAiRequestId())).not.toBeNull()
    expect(ask('a'.repeat(8))).not.toBeNull()
    expect(ask('a'.repeat(64))).not.toBeNull()
    expect(ask(undefined)).toBeNull()
    expect(ask(12345678)).toBeNull()
    expect(ask(['abcdefgh'])).toBeNull()
    expect(ask('a'.repeat(7))).toBeNull()
    expect(ask('a'.repeat(65))).toBeNull()
    for (const bad of ['abcd efgh', 'abcdefgh\n', '<script>x', 'abcdéfgh', 'abcd/efgh', '../../etc']) expect(ask(bad)).toBeNull()
  })

  it('makes request ids that pass its own check and differ', () => {
    const ids = new Set(Array.from({ length: 50 }, newAiRequestId))
    expect(ids.size).toBe(50)
    for (const id of ids) expect(isAiRequestId(id)).toBe(true)
  })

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

  it('accepts settings in a new game and on their own, strictly in range', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    expect(action({ type: 'newGame', mode: 'sharedPool', slotsPerRow: 1, boardLimit: 10, teamSize: 20, startEnergy: 0, extra: 1 })).toEqual({
      type: 'action',
      action: { type: 'newGame', mode: 'sharedPool', slotsPerRow: 1, boardLimit: 10, teamSize: 20, startEnergy: 0 },
    })
    expect(action({ type: 'newGame', mode: 'sharedPool', teamSize: null })).toEqual({
      type: 'action',
      action: { type: 'newGame', mode: 'sharedPool', teamSize: null },
    })
    for (const bad of [{ slotsPerRow: 7 }, { boardLimit: 0 }, { teamSize: 21 }, { startEnergy: -1 }, { startEnergy: null }, { slotsPerRow: '3' }]) {
      expect(action({ type: 'newGame', mode: 'sharedPool', ...bad })).toBeNull()
    }
    expect(action({ type: 'setSetting', setting: 'startEnergy', value: 3, extra: 1 })).toEqual({
      type: 'action',
      action: { type: 'setSetting', setting: 'startEnergy', value: 3 },
    })
    expect(action({ type: 'setSetting', setting: 'teamSize', value: null })).toEqual({
      type: 'action',
      action: { type: 'setSetting', setting: 'teamSize', value: null },
    })
    expect(action({ type: 'setSetting', setting: 'boardLimit', value: null })).toBeNull()
    expect(action({ type: 'setSetting', setting: 'boardLimit', value: 11 })).toBeNull()
    expect(action({ type: 'setSetting', setting: 'slotsPerRow', value: 2.5 })).toBeNull()
    expect(action({ type: 'setSetting', setting: 'slotsPerRow' })).toBeNull()
    expect(action({ type: 'setSetting', setting: 'gravity', value: 1 })).toBeNull()
    expect(action({ type: 'setSetting', setting: 'toString', value: 1 })).toBeNull()
  })

  it('accepts the layout actions, tidied, and rejects loose ones', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    expect(action({ type: 'setSetting', setting: 'rowCount', value: 3 })).toEqual({ type: 'action', action: { type: 'setSetting', setting: 'rowCount', value: 3 } })
    expect(action({ type: 'newGame', mode: 'sharedPool', rowCount: 1 })).toEqual({ type: 'action', action: { type: 'newGame', mode: 'sharedPool', rowCount: 1 } })
    for (const value of [0, LAYOUT_LIMITS.rows + 1, null, '2']) {
      expect(action({ type: 'setSetting', setting: 'rowCount', value })).toBeNull()
      expect(action({ type: 'newGame', mode: 'sharedPool', rowCount: value })).toBeNull()
    }
    expect(action({ type: 'renameZone', kind: 'rearguard', name: ' Bench ', extra: 1 })).toEqual({
      type: 'action',
      action: { type: 'renameZone', kind: 'rearguard', name: 'Bench' },
    })
    expect(action({ type: 'renameZone', kind: 'sharedPile2', name: 'Graveyard' })).not.toBeNull()
    for (const bad of [
      { kind: 'board', name: 'Bench' },
      { kind: 'toString', name: 'Bench' },
      { kind: 'rearguard', name: '  ' },
      { kind: 'rearguard', name: 'x'.repeat(LAYOUT_LIMITS.name + 1) },
      { kind: 'rearguard' },
      { name: 'Bench' },
    ]) {
      expect(action({ type: 'renameZone', ...bad })).toBeNull()
    }
    expect(action({ type: 'setPile', pile: 'pile1', on: true, secret: true, name: ' Hand ', extra: 1 })).toEqual({
      type: 'action',
      action: { type: 'setPile', pile: 'pile1', on: true, secret: true, name: 'Hand' },
    })
    expect(action({ type: 'setPile', pile: 'sharedPile1', on: false })).toEqual({ type: 'action', action: { type: 'setPile', pile: 'sharedPile1', on: false } })
    expect(action({ type: 'setPile', pile: 'sharedPile1', on: true, secret: false })).not.toBeNull()
    for (const bad of [
      { pile: 'sharedPile1', on: true, secret: true },
      { pile: 'pile3', on: true },
      { pile: 'team', on: true },
      { pile: 'pile1', on: 'true' },
      { pile: 'pile1' },
      { pile: 'pile1', on: true, secret: 'yes' },
      { pile: 'pile1', on: true, name: '' },
      { pile: 'pile1', on: true, name: 7 },
    ]) {
      expect(action({ type: 'setPile', ...bad })).toBeNull()
    }
  })

  it('accepts partial pile controls, layout confirmations and the source of a dragged card', () => {
    const parseAction = (action: object) => parse({ type: 'action', action })
    const counts = { gameNumber: 3, p1: 1, p2: 0 }
    const rows = { type: 'setSetting', setting: 'rowCount', value: 2, seen: { ...counts, rowCount: 3 } }
    const pile = { type: 'setPile', pile: 'pile1', secret: false, seen: { ...counts, on: true, secret: true } }
    const drop = { type: 'move', cardId: 'c1', from: 'p1.pile1', to: 'p1.vanguard', slot: 2 }
    for (const action of [rows, pile, drop, { type: 'setPile', pile: 'pile1', secret: true }]) {
      expect(parseAction(action)).toEqual({ type: 'action', action })
    }
    for (const action of [
      { ...drop, from: 'p9.pile1' },
      { ...rows, setting: 'boardLimit' },
      { ...rows, seen: { ...rows.seen, rowCount: null } },
      { ...rows, seen: { ...rows.seen, gameNumber: 0 } },
      { ...pile, seen: { ...pile.seen, p2: -1 } },
      { ...pile, seen: { ...pile.seen, secret: 'true' } },
      { ...pile, pile: 'sharedPile1' },
    ]) expect(parseAction(action)).toBeNull()
  })

  it('accepts the automations as a rule and a setting, strictly', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    expect(action({ type: 'setRule', rule: 'defeatAtZero', on: true })).toEqual({ type: 'action', action: { type: 'setRule', rule: 'defeatAtZero', on: true } })
    expect(action({ type: 'setSetting', setting: 'turnEnergy', value: 0 })).toEqual({ type: 'action', action: { type: 'setSetting', setting: 'turnEnergy', value: 0 } })
    expect(action({ type: 'newGame', mode: 'sharedPool', turnEnergy: 5 })).toEqual({ type: 'action', action: { type: 'newGame', mode: 'sharedPool', turnEnergy: 5 } })
    for (const value of [-1, 6, 1.5, null, '2']) {
      expect(action({ type: 'setSetting', setting: 'turnEnergy', value })).toBeNull()
      expect(action({ type: 'newGame', mode: 'sharedPool', turnEnergy: value })).toBeNull()
    }
    expect(action({ type: 'setRule', rule: 'defeatAtZero', on: 1 })).toBeNull()
  })

  it('accepts a move to a new zone, and not to a made-up one', () => {
    for (const to of ['p1.support', 'p2.pile2', 'sharedPile1']) {
      expect(parse({ type: 'action', action: { type: 'move', cardId: 'c1', to } })).toEqual({ type: 'action', action: { type: 'move', cardId: 'c1', to } })
    }
    for (const to of ['p1.pile3', 'sharedPile3', 'p1.sharedPile1', 'pile1']) {
      expect(parse({ type: 'action', action: { type: 'move', cardId: 'c1', to } })).toBeNull()
    }
  })

  it('accepts a table rule switch, and nothing loose', () => {
    expect(parse({ type: 'action', action: { type: 'setRule', rule: 'boardLimit', on: false, extra: 1 } })).toEqual({
      type: 'action',
      action: { type: 'setRule', rule: 'boardLimit', on: false },
    })
    expect(parse({ type: 'action', action: { type: 'setRule', rule: 'turnOrder', on: true } })).not.toBeNull()
    expect(parse({ type: 'action', action: { type: 'setRule', rule: 'ownSideOnly', on: 'false' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'setRule', rule: 'ownSideOnly', on: 0 } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'setRule', rule: 'ownSideOnly' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'setRule', rule: 'gravity', on: false } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'setRule', rule: 'toString', on: false } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'setRule', on: false } })).toBeNull()
  })

  it('accepts marker actions, tidied, and rejects loose ones', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    expect(action({ type: 'addMarkerType', name: ' Shield ', kind: 'counter', id: 'x' })).toEqual({
      type: 'action',
      action: { type: 'addMarkerType', name: 'Shield', kind: 'counter' },
    })
    expect(action({ type: 'addMarkerType', name: 'Stunned', kind: 'tag' })).not.toBeNull()
    expect(action({ type: 'addMarkerType', name: 'Shield', kind: 'dial' })).toBeNull()
    expect(action({ type: 'addMarkerType', name: '  ', kind: 'tag' })).toBeNull()
    expect(action({ type: 'addMarkerType', name: 'x'.repeat(MARKER_LIMITS.name + 1), kind: 'tag' })).toBeNull()
    expect(action({ type: 'addMarkerType', name: 7, kind: 'tag' })).toBeNull()
    expect(action({ type: 'renameMarkerType', markerId: 'mk-1', name: ' Guard ' })).toEqual({
      type: 'action',
      action: { type: 'renameMarkerType', markerId: 'mk-1', name: 'Guard' },
    })
    expect(action({ type: 'renameMarkerType', markerId: '', name: 'Guard' })).toBeNull()
    expect(action({ type: 'renameMarkerType', markerId: 'mk-1' })).toBeNull()
    expect(action({ type: 'removeMarkerType', markerId: 'mk-1', sneaky: 1 })).toEqual({
      type: 'action',
      action: { type: 'removeMarkerType', markerId: 'mk-1' },
    })
    expect(action({ type: 'removeMarkerType', markerId: 7 })).toBeNull()
    expect(action({ type: 'adjustMarker', cardId: 'c1', markerId: 'mk-1', delta: -2 })).toEqual({
      type: 'action',
      action: { type: 'adjustMarker', cardId: 'c1', markerId: 'mk-1', delta: -2 },
    })
    expect(action({ type: 'adjustMarker', cardId: 'c1', markerId: 'mk-1', delta: 1.5 })).toBeNull()
    expect(action({ type: 'adjustMarker', cardId: 'c1', markerId: 'mk-1', delta: MARKER_LIMITS.max + 1 })).toBeNull()
    expect(action({ type: 'adjustMarker', cardId: 'c1', delta: 1 })).toBeNull()
    expect(action({ type: 'setTag', cardId: 'c1', markerId: 'mk-1', on: true })).toEqual({
      type: 'action',
      action: { type: 'setTag', cardId: 'c1', markerId: 'mk-1', on: true },
    })
    expect(action({ type: 'setTag', cardId: 'c1', markerId: 'mk-1', on: 1 })).toBeNull()
    expect(action({ type: 'setTag', cardId: '', markerId: 'mk-1', on: false })).toBeNull()
  })

  it('accepts tracker actions, tidied, and rejects loose ones', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    const most = TRACKER_LIMITS.max - TRACKER_LIMITS.min
    expect(action({ type: 'addTracker', name: ' Life ', scope: 'perPlayer', start: 20, id: 'x' })).toEqual({
      type: 'action',
      action: { type: 'addTracker', name: 'Life', scope: 'perPlayer', start: 20 },
    })
    expect(action({ type: 'addTracker', name: 'Debt', scope: 'shared', start: TRACKER_LIMITS.min })).not.toBeNull()
    expect(action({ type: 'addTracker', name: 'Life', scope: 'team', start: 20 })).toBeNull()
    expect(action({ type: 'addTracker', name: 'Life', scope: 'toString', start: 20 })).toBeNull()
    expect(action({ type: 'addTracker', name: 'Life', scope: 'shared', start: TRACKER_LIMITS.max + 1 })).toBeNull()
    expect(action({ type: 'addTracker', name: 'Life', scope: 'shared', start: '20' })).toBeNull()
    expect(action({ type: 'addTracker', name: 'Life', scope: 'shared' })).toBeNull()
    expect(action({ type: 'addTracker', name: 'x'.repeat(TRACKER_LIMITS.name + 1), scope: 'shared', start: 0 })).toBeNull()
    expect(action({ type: 'renameTracker', trackerId: 'tr-1', name: ' Health ' })).toEqual({
      type: 'action',
      action: { type: 'renameTracker', trackerId: 'tr-1', name: 'Health' },
    })
    expect(action({ type: 'renameTracker', trackerId: 'tr-1', name: ' ' })).toBeNull()
    expect(action({ type: 'removeTracker', trackerId: 'tr-1', sneaky: 1 })).toEqual({ type: 'action', action: { type: 'removeTracker', trackerId: 'tr-1' } })
    expect(action({ type: 'removeTracker', trackerId: '' })).toBeNull()
    expect(action({ type: 'adjustTracker', trackerId: 'tr-1', side: 'p2', delta: -3 })).toEqual({
      type: 'action',
      action: { type: 'adjustTracker', trackerId: 'tr-1', side: 'p2', delta: -3 },
    })
    expect(action({ type: 'adjustTracker', trackerId: 'tr-1', side: 'shared', delta: most })).not.toBeNull()
    expect(action({ type: 'adjustTracker', trackerId: 'tr-1', side: 'shared', delta: most + 1 })).toBeNull()
    expect(action({ type: 'adjustTracker', trackerId: 'tr-1', side: 'p3', delta: 1 })).toBeNull()
    expect(action({ type: 'adjustTracker', trackerId: 'tr-1', side: 'p1', delta: 0.5 })).toBeNull()
    expect(action({ type: 'adjustTracker', trackerId: 7, side: 'p1', delta: 1 })).toBeNull()
    // S4: the game it is meant for, kept; a bad one refused rather than dropped.
    expect(action({ type: 'adjustTracker', trackerId: 'tr-1', side: 'p1', delta: 1, gameNumber: 3 })).toEqual({
      type: 'action',
      action: { type: 'adjustTracker', trackerId: 'tr-1', side: 'p1', delta: 1, gameNumber: 3 },
    })
    for (const gameNumber of [0, 1.5, '3', null]) expect(action({ type: 'adjustTracker', trackerId: 'tr-1', side: 'p1', delta: 1, gameNumber })).toBeNull()
  })

  it('accepts turn marker actions and rejects loose ones', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    expect(action({ type: 'startTurns', first: 'random' })).toEqual({ type: 'action', action: { type: 'startTurns', first: 'random' } })
    expect(action({ type: 'startTurns', first: 'p2', extra: 1 })).toEqual({ type: 'action', action: { type: 'startTurns', first: 'p2' } })
    expect(action({ type: 'startTurns', first: 'p3' })).toBeNull()
    expect(action({ type: 'startTurns' })).toBeNull()
    expect(action({ type: 'endTurn', turn: 3 })).toEqual({ type: 'action', action: { type: 'endTurn', turn: 3 } })
    expect(action({ type: 'endTurn' })).toBeNull()
    expect(action({ type: 'endTurn', turn: 0 })).toBeNull()
    expect(action({ type: 'setTurn', seat: 'p1', number: MAX_TURN })).toEqual({ type: 'action', action: { type: 'setTurn', seat: 'p1', number: MAX_TURN } })
    expect(action({ type: 'setTurn', seat: 'p1', number: MAX_TURN + 1 })).toBeNull()
    expect(action({ type: 'setTurn', seat: 'p1', number: 1.5 })).toBeNull()
    expect(action({ type: 'setTurn', number: 2 })).toBeNull()
    expect(action({ type: 'stopTurns', sneaky: 1 })).toEqual({ type: 'action', action: { type: 'stopTurns' } })
  })

  it('accepts dice, a coin and a random pick, and rejects loose ones', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    expect(action({ type: 'rollDice', count: 2, sides: 6, extra: 1 })).toEqual({ type: 'action', action: { type: 'rollDice', count: 2, sides: 6 } })
    expect(action({ type: 'rollDice', count: MAX_DICE, sides: 100 })).not.toBeNull()
    expect(action({ type: 'rollDice', count: MAX_DICE + 1, sides: 6 })).toBeNull()
    expect(action({ type: 'rollDice', count: 0, sides: 6 })).toBeNull()
    expect(action({ type: 'rollDice', count: 1, sides: 7 })).toBeNull()
    expect(action({ type: 'rollDice', count: 1, sides: '6' })).toBeNull()
    expect(action({ type: 'rollDice', count: 1.5, sides: 6 })).toBeNull()
    expect(action({ type: 'flipCoin', result: 'heads' })).toEqual({ type: 'action', action: { type: 'flipCoin' } })
    expect(action({ type: 'pickAtRandom', from: 'both' })).toEqual({ type: 'action', action: { type: 'pickAtRandom', from: 'both' } })
    expect(action({ type: 'pickAtRandom', from: 'p2', cardId: 'c1' })).toEqual({ type: 'action', action: { type: 'pickAtRandom', from: 'p2' } })
    expect(action({ type: 'pickAtRandom', from: 'pool' })).toBeNull()
    expect(action({ type: 'pickAtRandom' })).toBeNull()
  })

  it('accepts a note, tidied onto one line, and rejects a bad one', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    expect(action({ type: 'addNote', text: ' Mage feels\n too  strong ', note: false, seat: 'p2' })).toEqual({
      type: 'action',
      action: { type: 'addNote', text: 'Mage feels too strong' },
    })
    expect(action({ type: 'addNote', text: 'x'.repeat(NOTE_MAX) })).not.toBeNull()
    for (const text of ['x'.repeat(NOTE_MAX + 1), '  ', '\n', '', 7, null, ['hi'], { toString: 'hi' }, undefined]) {
      expect(action({ type: 'addNote', text })).toBeNull()
    }
  })

  it('accepts the result actions and rejects a bad winner', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    for (const winner of ['p1', 'p2', 'draw']) {
      expect(action({ type: 'recordResult', winner, sides: {}, at: 1 })).toEqual({ type: 'action', action: { type: 'recordResult', winner } })
    }
    for (const winner of ['p3', 'toString', '', null, 1, undefined]) expect(action({ type: 'recordResult', winner })).toBeNull()
    expect(action({ type: 'removeLastResult', count: 5 })).toEqual({ type: 'action', action: { type: 'removeLastResult' } })
    expect(action({ type: 'clearResults', keep: 1 })).toEqual({ type: 'action', action: { type: 'clearResults' } })
  })

  it('keeps the results a Remove last or Clear all was made for, and rejects a bad list', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    for (const type of ['removeLastResult', 'clearResults']) {
      expect(action({ type, seen: { count: 2, newest: 9000, extra: 1 } })).toEqual({ type: 'action', action: { type, seen: { count: 2, newest: 9000 } } })
      expect(action({ type, seen: { count: 0, newest: null } })).toEqual({ type: 'action', action: { type, seen: { count: 0, newest: null } } })
      const unnumbered = { count: 2, newest: 0, legacy: '[[0,1000],[0,2000]]' }
      expect(action({ type, seen: unnumbered })).toEqual({ type: 'action', action: { type, seen: unnumbered } })
      expect(action({ type, seen: { count: 2, newest: 0 } })).toBeNull()
      expect(action({ type, seen: { ...unnumbered, legacy: [] } })).toBeNull()
      expect(action({ type, seen: { ...unnumbered, newest: 9000 } })).toBeNull()
      const bad = [null, 2, [], { count: 2 }, { count: -1, newest: 1 }, { count: 1.5, newest: 1 }, { count: 2, newest: '9000' }, { count: 2, newest: NaN }, { count: 2, newest: null }, { count: 0, newest: 1 }, { count: 2, newest: -1 }, { count: 2, newest: 1.5 }, { count: 2, newestAt: 9000 }]
      for (const seen of bad) expect(action({ type, seen })).toBeNull()
    }
  })

  it('fits a full unnumbered results list with names that are expensive to JSON-escape', () => {
    const label = '\ud800'.repeat(CHARACTER_LIMITS.name)
    const name = '\ud800'.repeat(PLAYER_NAME_MAX)
    const result: GameResult = {
      n: 0, at: 1000, mode: 'ownDecks', winner: 'p1', names: { p1: name, p2: name }, turn: MAX_TURN,
      sides: { p1: { board: [], defeated: Array(MAX_CHARACTERS * 2).fill(label) }, p2: { board: [], defeated: [] } },
    }
    const message = { type: 'action', action: { type: 'clearResults', seen: seenResults(Array(MAX_RESULTS).fill(result)) } }
    expect(parse(message)).toEqual(message)
  })

  it('keeps the game number a result is meant for, and rejects a bad one', () => {
    const action = (value: object) => parse({ type: 'action', action: value })
    expect(action({ type: 'recordResult', winner: 'p1', gameNumber: 3 })).toEqual({
      type: 'action',
      action: { type: 'recordResult', winner: 'p1', gameNumber: 3 },
    })
    for (const gameNumber of [0, -1, 1.5, '3', null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 2, [3]]) {
      expect(action({ type: 'recordResult', winner: 'p1', gameNumber })).toBeNull()
    }
  })

  it('accepts an edited character and tidies it', () => {
    const def = { name: ' Aldric ', role: 'Knight', hp: 14, trait: '', abilities: [{ name: 'Strike', cost: 0, text: 'Hit.', sneaky: 1 }] }
    expect(parse({ type: 'action', action: { type: 'editCharacter', defId: 'aldric', def: { ...def, id: 'other' } } })).toEqual({
      type: 'action',
      action: {
        type: 'editCharacter',
        defId: 'aldric',
        def: { name: 'Aldric', role: 'Knight', hp: 14, trait: '', abilities: [{ name: 'Strike', cost: 0, text: 'Hit.' }] },
      },
    })
  })

  it('rejects a malformed edited character', () => {
    const def = { name: 'Aldric', role: 'Knight', hp: 14, trait: '', abilities: [] }
    const edit = (changes: object) => parse({ type: 'action', action: { type: 'editCharacter', defId: 'aldric', def: { ...def, ...changes } } })
    expect(edit({})).not.toBeNull()
    expect(edit({ hp: '14' })).toBeNull()
    expect(edit({ hp: 1000 })).toBeNull()
    expect(edit({ name: 7 })).toBeNull()
    expect(edit({ trait: 'x'.repeat(301) })).toBeNull()
    expect(edit({ abilities: 'none' })).toBeNull()
    expect(edit({ abilities: [{ name: 'Strike', cost: -1, text: '' }] })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'editCharacter', defId: 'aldric' } })).toBeNull()
  })

  it('accepts a new character and a deleted one', () => {
    const def = { name: ' Vex ', role: 'Rogue', hp: 9, trait: '', abilities: [], id: 'aldric' }
    expect(parse({ type: 'action', action: { type: 'addCharacter', def, to: 'team' } })).toEqual({
      type: 'action',
      action: { type: 'addCharacter', def: { name: 'Vex', role: 'Rogue', hp: 9, trait: '', abilities: [] }, to: 'team' },
    })
    expect(parse({ type: 'action', action: { type: 'removeCharacter', defId: 'aldric', sneaky: 1 } })).toEqual({
      type: 'action',
      action: { type: 'removeCharacter', defId: 'aldric' },
    })
  })

  it('rejects a malformed new or deleted character', () => {
    const def = { name: 'Vex', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    const add = (action: object) => parse({ type: 'action', action: { type: 'addCharacter', def, to: 'reserve', ...action } })
    expect(add({})).not.toBeNull()
    expect(add({ to: 'pool' })).toBeNull()
    expect(add({ to: undefined })).toBeNull()
    expect(add({ def: { ...def, hp: 0 } })).toBeNull()
    expect(add({ def: undefined })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'removeCharacter', defId: '' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'removeCharacter', defId: 7 } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'removeCharacter', defId: 'x'.repeat(65) } })).toBeNull()
  })

  it('accepts a card set and tidies it', () => {
    const def = { name: ' Vex ', role: 'Rogue', hp: 9, trait: '', abilities: [], id: 'aldric' }
    expect(parse({ type: 'action', action: { type: 'loadCharacters', name: ' Pirates ', characters: [def, def] } })).toEqual({
      type: 'action',
      action: {
        type: 'loadCharacters',
        name: 'Pirates',
        characters: [
          { name: 'Vex', role: 'Rogue', hp: 9, trait: '', abilities: [] },
          { name: 'Vex', role: 'Rogue', hp: 9, trait: '', abilities: [] },
        ],
      },
    })
  })

  it('rejects a malformed card set', () => {
    const def = { name: 'Vex', role: 'Rogue', hp: 9, trait: '', abilities: [] }
    const load = (action: object) => parse({ type: 'action', action: { type: 'loadCharacters', name: 'Set', characters: [def], ...action } })
    expect(load({})).not.toBeNull()
    expect(load({ name: '' })).not.toBeNull()
    expect(load({ name: undefined })).toBeNull()
    expect(load({ name: 7 })).toBeNull()
    expect(load({ name: 'x'.repeat(201) })).toBeNull()
    expect(load({ characters: [] })).toBeNull()
    expect(load({ characters: def })).toBeNull()
    expect(load({ characters: [def, { ...def, hp: 0 }] })).toBeNull()
    expect(load({ characters: [def, null] })).toBeNull()
    expect(load({ characters: Array(MAX_CHARACTERS + 1).fill(def) })).toBeNull()
  })

  it('takes the biggest card set a browser can send, and nothing much bigger', () => {
    // Every field at its limit in letters that take six characters of JSON each: control characters
    // (\u0001) in the long texts, and lone surrogates (\ud800) in names and roles, which drop control characters.
    const text = (length: number) => '\u0001'.repeat(length)
    const label = (length: number) => '\ud800'.repeat(length)
    const ability = { name: label(CHARACTER_LIMITS.name), cost: CHARACTER_LIMITS.cost, text: text(CHARACTER_LIMITS.text) }
    const def = {
      name: label(CHARACTER_LIMITS.name),
      role: label(CHARACTER_LIMITS.role),
      hp: CHARACTER_LIMITS.hp,
      trait: text(CHARACTER_LIMITS.text),
      abilities: Array(CHARACTER_LIMITS.abilities).fill(ability),
    }
    const message = JSON.stringify({ type: 'action', action: { type: 'loadCharacters', name: 'Big', characters: Array(MAX_CHARACTERS).fill(def) } })
    expect(message.length).toBeLessThan(MAX_MESSAGE_LENGTH)
    expect(parseClientMessage(message)).not.toBeNull()
    expect(parseClientMessage(JSON.stringify({ type: 'hello', token: 'abc', name: ' '.repeat(MAX_MESSAGE_LENGTH) }))).toBeNull()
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

describe('aiEntryText', () => {
  it("shows the model's words then the room's note, the note alone when nothing changed, and an old entry as it is", () => {
    expect(aiEntryText({ text: 'Done.' })).toBe('Done.')
    expect(aiEntryText({ text: 'Done.', notMade: 'Made 1 change. 1 could not be made.', changed: true })).toBe('Done.\n\nMade 1 change. 1 could not be made.')
    expect(aiEntryText({ text: 'Vex has 2 HP.', notMade: 'Made no changes. 1 could not be made.' })).toBe('Made no changes. 1 could not be made.')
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

describe('loading a scenario', () => {
  const scenario = scenarioFromState(createGame(SAMPLE_CHARACTERS, { mode: 'ownDecks' }, () => 0), 'Turn 5')!

  it('accepts a scenario, checked and tidied, and rejects a bad one', () => {
    expect(parse({ type: 'action', action: { type: 'loadScenario', scenario: { ...scenario, extra: 1 }, sneaky: true } })).toEqual({
      type: 'action',
      action: { type: 'loadScenario', scenario },
    })
    expect(parse({ type: 'action', action: { type: 'loadScenario' } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'loadScenario', scenario: { ...scenario, version: 2 } } })).toBeNull()
    expect(parse({ type: 'action', action: { type: 'loadScenario', scenario: { ...scenario, zones: { 'p1.support': [] } } } })).toBeNull()
  })

  it('takes the biggest scenario a browser can send', () => {
    // Every text at its limit in letters that take six characters of JSON each, every id at its
    // longest, and one card of each of 60 characters for each player, with every marker at 99. Long
    // texts in control characters (\u0001); names, which drop those, in lone surrogates (\ud800), the
    // ones that must differ ending in two other lone ones.
    const end = (i: number) => String.fromCharCode(0xd801 + (i % 18), 0xd801 + Math.floor(i / 18))
    const label = (length: number, i = 0) => '\ud800'.repeat(length - 2) + end(i)
    const text = (length: number) => '\u0001'.repeat(length)
    const id = (prefix: string, i: number) => `${prefix}${i}`.padEnd(32, '-')
    const ability = { name: label(CHARACTER_LIMITS.name), cost: CHARACTER_LIMITS.cost, text: text(CHARACTER_LIMITS.text) }
    const characters = Array.from({ length: MAX_CHARACTERS }, (_, i) => ({
      id: id('c', i),
      name: label(CHARACTER_LIMITS.name),
      role: label(CHARACTER_LIMITS.role),
      hp: CHARACTER_LIMITS.hp,
      trait: text(CHARACTER_LIMITS.text),
      abilities: Array(CHARACTER_LIMITS.abilities).fill(ability),
    }))
    const markerTypes = Array.from({ length: MARKER_LIMITS.types }, (_, i) => ({ id: id('m', i), name: label(MARKER_LIMITS.name, i), kind: 'counter', color: 7 }))
    const markers = Object.fromEntries(markerTypes.map((type) => [type.id, MARKER_LIMITS.max]))
    const card = (character: string, slot?: number) => ({
      character,
      hp: Number.MAX_SAFE_INTEGER,
      energy: Number.MAX_SAFE_INTEGER,
      markers,
      ...(slot !== undefined ? { slot } : {}),
    })
    const zones: Record<string, unknown[]> = {}
    for (const seat of ['p1', 'p2']) {
      const ids = characters.map((c) => c.id)
      // Three full rows of six, and the rest in the team.
      for (const kind of ['vanguard', 'rearguard', 'support']) zones[`${seat}.${kind}`] = ids.splice(0, 6).map((c, slot) => card(c, slot))
      zones[`${seat}.team`] = ids.map((c) => card(c))
    }
    const biggest = {
      ...scenario,
      name: label(40),
      settings: { ...scenario.settings, rowCount: LAYOUT_LIMITS.rows, slotsPerRow: 6 },
      zoneNames: Object.fromEntries(Object.keys(scenario.zoneNames).map((kind, i) => [kind, label(LAYOUT_LIMITS.name, i)])),
      characters,
      markerTypes,
      trackers: Array.from({ length: TRACKER_LIMITS.trackers }, (_, i) => ({
        name: label(TRACKER_LIMITS.name, i),
        scope: 'perPlayer',
        start: TRACKER_LIMITS.min,
        values: { p1: TRACKER_LIMITS.min, p2: TRACKER_LIMITS.min },
      })),
      turnMarker: { seat: 'p2', number: MAX_TURN },
      zones,
    }
    const message = JSON.stringify({ type: 'action', action: { type: 'loadScenario', scenario: biggest } })
    expect(message.length).toBeLessThan(MAX_MESSAGE_LENGTH)
    const parsed = parseClientMessage(message)
    expect(parsed).not.toBeNull()
    expect(JSON.stringify(parsed).length).toBe(message.length)
  })
})

describe('saved scenario messages', () => {
  const id = 'sc-abcdefgh1234'
  it('accepts a save, load, rename and delete', () => {
    expect(parse({ type: 'saveScenario', name: ' Turn 5 ', extra: 1 })).toEqual({ type: 'saveScenario', name: ' Turn 5 ' })
    expect(parse({ type: 'loadSavedScenario', id })).toEqual({ type: 'loadSavedScenario', id })
    expect(parse({ type: 'renameSavedScenario', id, name: 'Late game' })).toEqual({ type: 'renameSavedScenario', id, name: 'Late game' })
    expect(parse({ type: 'deleteSavedScenario', id })).toEqual({ type: 'deleteSavedScenario', id })
    // A name that is empty or a little too long still reaches the room, which says what is wrong with it.
    expect(parse({ type: 'saveScenario', name: '' })).not.toBeNull()
    expect(parse({ type: 'saveScenario', name: 'x'.repeat(MAX_SENT_SCENARIO_NAME) })).not.toBeNull()
  })

  it('rejects loose ones', () => {
    expect(parse({ type: 'saveScenario' })).toBeNull()
    expect(parse({ type: 'saveScenario', name: 7 })).toBeNull()
    expect(parse({ type: 'saveScenario', name: 'x'.repeat(MAX_SENT_SCENARIO_NAME + 1) })).toBeNull()
    for (const bad of [undefined, '', 'scenario:sc-abcdefgh', '../x', '__proto__', 'sc-' + 'a'.repeat(40)]) {
      expect(parse({ type: 'loadSavedScenario', id: bad })).toBeNull()
      expect(parse({ type: 'deleteSavedScenario', id: bad })).toBeNull()
      expect(parse({ type: 'renameSavedScenario', id: bad, name: 'X' })).toBeNull()
    }
    expect(parse({ type: 'renameSavedScenario', id })).toBeNull()
  })

  it('carries the name the player confirmed on a load or delete, when there is one', () => {
    expect(parse({ type: 'loadSavedScenario', id, name: 'Opening', request: 1 })).toEqual({ type: 'loadSavedScenario', id, name: 'Opening', request: 1 })
    expect(parse({ type: 'deleteSavedScenario', id, name: 'Opening' })).toEqual({ type: 'deleteSavedScenario', id, name: 'Opening' })
    expect(parse({ type: 'deleteSavedScenario', id, name: 7 })).toBeNull()
    expect(parse({ type: 'loadSavedScenario', id, name: 'x'.repeat(MAX_SENT_SCENARIO_NAME + 1) })).toBeNull()
  })

  it('carries a request number, when there is one, so an answer can be matched to its request', () => {
    expect(parse({ type: 'saveScenario', name: 'A', request: 7 })).toEqual({ type: 'saveScenario', name: 'A', request: 7 })
    expect(parse({ type: 'loadSavedScenario', id, request: 1 })).toEqual({ type: 'loadSavedScenario', id, request: 1 })
    expect(parse({ type: 'renameSavedScenario', id, name: 'B', request: 2 })).toEqual({ type: 'renameSavedScenario', id, name: 'B', request: 2 })
    expect(parse({ type: 'deleteSavedScenario', id, request: 3 })).toEqual({ type: 'deleteSavedScenario', id, request: 3 })
    for (const bad of [0, -1, 1.5, '7', null, Number.MAX_SAFE_INTEGER + 2]) {
      expect(parse({ type: 'saveScenario', name: 'A', request: bad })).toBeNull()
      expect(parse({ type: 'deleteSavedScenario', id, request: bad })).toBeNull()
    }
  })
})

describe('parseAiResult', () => {
  const good = { type: 'aiResult', id: 'request-1', ok: true, reason: 'ok', message: 'Done.', changes: 2 }

  it('takes a well-formed result, without its type', () => {
    expect(parseAiResult(good)).toEqual({ id: 'request-1', ok: true, reason: 'ok', message: 'Done.', changes: 2 })
    expect(parseAiResult({ ...good, ok: false, reason: 'busy', changes: 0 })).toMatchObject({ ok: false, reason: 'busy' })
  })

  it('rejects a malformed one, so it neither crashes the panel nor settles a request', () => {
    for (const bad of [
      null,
      'aiResult',
      { ...good, type: 'ai' },
      { ...good, id: undefined },
      { ...good, id: 'short' },
      { ...good, ok: 'yes' },
      { ...good, reason: 'exploded' },
      { ...good, reason: 'toString' },
      // ok and reason must agree: only `ok` is a success.
      { ...good, ok: false },
      { ...good, ok: true, reason: 'failed' },
      { ...good, message: {} },
      { ...good, message: undefined },
      { ...good, changes: -1 },
      { ...good, changes: 1.5 },
      { ...good, changes: '2' },
    ]) {
      expect(parseAiResult(bad)).toBeNull()
    }
  })

  it('shortens a very long message', () => {
    const result = parseAiResult({ ...good, message: 'x'.repeat(MAX_AI_RESULT_MESSAGE * 3) })
    expect(result?.message.length).toBe(MAX_AI_RESULT_MESSAGE)
    expect(result?.message.endsWith('…')).toBe(true)
  })
})

describe('action numbers', () => {
  const flip = { type: 'flipCoin' }

  it('keeps an action number, and still takes an action without one from an older browser', () => {
    expect(parse({ type: 'action', action: flip, seq: 1 })).toEqual({ type: 'action', action: flip, seq: 1 })
    expect(parse({ type: 'action', action: flip, seq: Number.MAX_SAFE_INTEGER })).toEqual({ type: 'action', action: flip, seq: Number.MAX_SAFE_INTEGER })
    expect(parse({ type: 'action', action: flip })).toEqual({ type: 'action', action: flip })
  })

  it('refuses the whole message when its number is malformed', () => {
    for (const seq of [0, -1, 1.5, '1', null, true, [1], {}, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parse({ type: 'action', action: flip, seq })).toBeNull()
    }
    expect(parseClientMessage('{"type":"action","action":{"type":"flipCoin"},"seq":1e400}')).toBeNull()
  })

  it('still refuses a bad action that has a good number', () => {
    expect(parse({ type: 'action', action: { type: 'nope' }, seq: 1 })).toBeNull()
  })

  it('checks numbers with isActionSeq', () => {
    expect(isActionSeq(1)).toBe(true)
    expect(isActionSeq(0)).toBe(false)
    expect(isActionSeq(2.5)).toBe(false)
    expect(isActionSeq('3')).toBe(false)
  })
})

describe('tabs and named undos', () => {
  it('keeps a tab id on hello, and still takes a hello without one from an older browser', () => {
    const tab = newTabId()
    expect(isTabId(tab)).toBe(true)
    expect(parse({ type: 'hello', token: 'abc', name: 'Josh', tab })).toEqual({ type: 'hello', token: 'abc', name: 'Josh', tab })
    expect(parse({ type: 'hello', token: 'abc', name: 'Josh' })).toEqual({ type: 'hello', token: 'abc', name: 'Josh' })
  })

  it('refuses a hello with a malformed tab id', () => {
    for (const tab of ['short', 'a'.repeat(65), 'has space!', 7, null]) expect(parse({ type: 'hello', token: 'abc', name: 'Josh', tab })).toBeNull()
  })

  it('makes tab ids that differ', () => {
    expect(new Set(Array.from({ length: 20 }, newTabId)).size).toBe(20)
  })

  it("keeps an undo's own number and the number of the action it names", () => {
    expect(parse({ type: 'undo', seq: 4, of: 3 })).toEqual({ type: 'undo', seq: 4, of: 3 })
    expect(parse({ type: 'undo', seq: 4 })).toEqual({ type: 'undo', seq: 4 })
    expect(parse({ type: 'undo' })).toEqual({ type: 'undo' })
  })

  it('refuses an undo with a malformed number', () => {
    for (const bad of [0, -1, 1.5, '2', null]) {
      expect(parse({ type: 'undo', seq: bad })).toBeNull()
      expect(parse({ type: 'undo', seq: 9, of: bad })).toBeNull()
    }
  })
})

describe('seqOfUnreadable', () => {
  it('finds the number on a message the room cannot read, so it can still be answered', () => {
    expect(seqOfUnreadable(JSON.stringify({ type: 'action', action: { type: 'fromTheFuture' }, seq: 7 }))).toBe(7)
    expect(seqOfUnreadable(JSON.stringify({ type: 'somethingNew', seq: 3 }))).toBe(3)
    expect(seqOfUnreadable(JSON.stringify({ type: 'undo', seq: 2, of: 'x' }))).toBe(2)
  })

  it('finds nothing in junk or a number that is not a safe positive integer', () => {
    const junk = ['not json', '[]', 'null', '7', JSON.stringify({ seq: '7' }), JSON.stringify({ type: 'action', seq: 0 }), JSON.stringify({ type: 'action', seq: 2.5 }), '{"type":"action","seq":1e400}']
    for (const raw of junk) expect(seqOfUnreadable(raw)).toBeNull()
    // Too long to read at all.
    expect(seqOfUnreadable(JSON.stringify({ type: 'action', seq: 1, pad: ' '.repeat(MAX_MESSAGE_LENGTH) }))).toBeNull()
  })
})
