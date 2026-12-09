import { describe, expect, it } from 'vitest'
import type { ArchivedNote, ArchivedResult, SessionSummary } from '../../shared/archive.ts'
import { resultStats, type GameResult } from '../../shared/game.ts'
import {
  collectConfigBadges, filterNotes, filterResults, filterSessions, summarizeBalance, timeWindowStart,
  type ArchiveFilters,
} from './adminHelpers.ts'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 9, 12)
const all: ArchiveFilters = { window: 'all', now: NOW }

function note(id: string, props: Partial<ArchivedNote> = {}): ArchivedNote {
  return {
    id, sessionId: 'session-room', roomId: 'amber', source: 'room',
    text: 'Shield feels strong', author: 'Ada', logId: 1, at: NOW, seat: 'p1',
    gameNumber: 1, turn: 3, mode: 'sharedPool', configBadges: ['Guard rails'], ...props,
  }
}

function recorded(id: string, game: Partial<GameResult> = {}, props: Partial<ArchivedResult> = {}): ArchivedResult {
  return {
    id, sessionId: 'session-room', roomId: 'amber', source: 'room', configBadges: ['Guard rails'], ...props,
    result: {
      n: 1, at: NOW, mode: 'sharedPool', winner: 'p1', names: { p1: 'Ada', p2: 'Bea' }, turn: null,
      sides: { p1: { board: [], defeated: [] }, p2: { board: [], defeated: [] } },
      ...game,
    },
  }
}

function session(id: string, props: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id, roomId: 'amber', source: 'room', status: 'live', createdAt: NOW - DAY, updatedAt: NOW, archivedAt: null,
    players: { p1: 'Ada', p2: 'Bea' }, mode: 'sharedPool', configBadges: ['Guard rails'],
    gameCount: 0, noteCount: 0, resultCount: 0, scenarioCount: 0, logCount: 0, aiCount: 0, ...props,
  }
}

describe('timeWindowStart', () => {
  it('returns no boundary for all time and uses elapsed hours or days for other windows', () => {
    expect(timeWindowStart('all', NOW)).toBeNull()
    expect(timeWindowStart('24h', NOW)).toBe(NOW - DAY)
    expect(timeWindowStart('7d', NOW)).toBe(NOW - 7 * DAY)
    expect(timeWindowStart('30d', NOW)).toBe(NOW - 30 * DAY)
  })
})

describe('collectConfigBadges', () => {
  it('deduplicates badges across and within items and sorts them by label', () => {
    const input = [
      { configBadges: Object.freeze(['Take turns', 'Free draft', 'Take turns']) },
      { configBadges: Object.freeze(['Own deck', 'Free draft']) },
      { configBadges: [] },
    ]
    expect(collectConfigBadges(input)).toEqual(['Free draft', 'Own deck', 'Take turns'])
    expect(input[0].configBadges[0]).toBe('Take turns')
    expect(collectConfigBadges([])).toEqual([])
  })
})

describe('filterNotes', () => {
  const room = note('room', { at: NOW - DAY })
  const practice = note('practice', {
    sessionId: 'session-practice', roomId: null, source: 'practice', author: 'Bea', text: 'Cost too low',
    mode: 'ownDecks', configBadges: ['No board limit'], at: NOW - DAY - 1,
  })
  const notes = Object.freeze([practice, room])

  it.each([' SHIELD ', 'aDa', 'AMBER', 'gUaRd rAiLs'])('matches %j across text, author, room and config badges', (q) => {
    expect(filterNotes(notes, { ...all, q })).toEqual([room])
  })

  it('keeps input order and treats whitespace as an empty search', () => {
    expect(filterNotes(notes, { ...all, q: '  ' })).toEqual([practice, room])
    expect(filterNotes(notes, { ...all, q: 'not found' })).toEqual([])
    expect(filterNotes([], all)).toEqual([])
  })

  it('combines search with mode, session, exact badge and time filters', () => {
    const filters = { ...all, q: 'COST', mode: practice.mode, sessionId: practice.sessionId, badge: 'No board limit' }
    expect(filterNotes(notes, { ...filters, window: '7d' })).toEqual([practice])
    expect(filterNotes(notes, { ...filters, window: '24h' })).toEqual([])
    expect(filterNotes(notes, { ...filters, mode: 'drawKeep' })).toEqual([])
    expect(filterNotes(notes, { ...filters, sessionId: room.sessionId })).toEqual([])
    expect(filterNotes(notes, { ...filters, badge: 'board limit' })).toEqual([])
    expect(filterNotes(notes, { ...all, window: '24h' })).toEqual([room])
  })
})

describe('filterResults', () => {
  const recent = recorded('recent', { at: NOW - 7 * DAY, mode: 'drawKeep' })
  const older = recorded('older', { at: NOW - 7 * DAY - 1, mode: 'ownDecks' }, {
    sessionId: 'practice', roomId: null, source: 'practice', configBadges: ['Fast turn'],
  })
  const current = recorded('current')
  const future = recorded('future', { at: NOW + 1 })
  const results = Object.freeze([recent, older, current, future])

  it('uses the outcome timestamp, with inclusive window boundaries', () => {
    expect(filterResults(results, { ...all, window: '7d' })).toEqual([recent, current])
    expect(filterResults(results, { ...all, window: '24h' })).toEqual([current])
    expect(filterResults(results, all)).toEqual(results)
  })

  it('uses the recorded mode and enforces both session and badge filters', () => {
    expect(filterResults(results, { ...all, mode: 'ownDecks', sessionId: 'practice', badge: 'Fast turn', window: '30d' })).toEqual([older])
    expect(filterResults(results, { ...all, sessionId: 'practice', badge: 'Guard rails' })).toEqual([])
    expect(filterResults(results, { ...all, mode: 'sharedPool', sessionId: 'practice' })).toEqual([])
  })
})

describe('summarizeBalance', () => {
  const mirror = recorded('mirror', {
    turn: 9, sides: {
      p1: { board: ['Iris', 'Zephyr', 'Iris'], defeated: ['Iris'] },
      p2: { board: ['Iris'], defeated: ['Bram'] },
    },
  })
  const draw = recorded('draw', {
    winner: 'draw', turn: 10, sides: { p1: { board: ['Bram'], defeated: ['Iris', 'Iris'] }, p2: { board: ['Zephyr'], defeated: [] } },
  })
  const untracked = recorded('untracked', {
    winner: 'p2', sides: { p1: { board: ['Zephyr'], defeated: [] }, p2: { board: [], defeated: ['Zephyr'] } },
  })
  const games = Object.freeze([mirror, draw, untracked])

  it('keeps shared outcome and per-side appearance counts with added percentages', () => {
    const stats = summarizeBalance(games)
    const shared = resultStats(games.map(({ result }) => result))
    expect(stats).toMatchObject({ games: 3, draws: 1, trackedTurnGames: 2, avgTurn: 9.5, uniqueCharacters: 3, winsByName: shared.winsByName, winsBySeat: shared.winsBySeat })
    expect(stats.characters).toMatchObject(shared.characters)
    expect(stats.characters).toEqual([
      { name: 'Zephyr', games: 4, wins: 2, losses: 1, draws: 1, defeated: 1, winRate: 50, playRate: 100 },
      { name: 'Iris', games: 3, wins: 1, losses: 1, draws: 1, defeated: 3, winRate: 100 / 3, playRate: 200 / 3 },
      { name: 'Bram', games: 2, wins: 0, losses: 1, draws: 1, defeated: 1, winRate: 0, playRate: 200 / 3 },
    ])
  })

  it('rounds tracked turns to one decimal and skips games without a turn', () => {
    expect(summarizeBalance([...games, recorded('tracked', { turn: 12 })]).avgTurn).toBe(10.3)
    expect(summarizeBalance([untracked])).toMatchObject({ avgTurn: null, trackedTurnGames: 0 })
    expect(summarizeBalance([])).toMatchObject({ avgTurn: null, trackedTurnGames: 0, uniqueCharacters: 0, games: 0, characters: [] })
  })

  it('sorts ascending by name and descending by numeric metrics with stable alphabetical ties', () => {
    const names = (sort: Parameters<typeof summarizeBalance>[1]) => summarizeBalance(games, sort).characters.map(({ name }) => name)
    expect(names({ key: 'name' })).toEqual(['Bram', 'Iris', 'Zephyr'])
    expect(names({ key: 'name', direction: 'descending' })).toEqual(['Zephyr', 'Iris', 'Bram'])
    expect(names({ key: 'games', direction: 'ascending' })).toEqual(['Bram', 'Iris', 'Zephyr'])
    expect(names({ key: 'wins' })).toEqual(['Zephyr', 'Iris', 'Bram'])
    expect(names({ key: 'winRate' })).toEqual(['Zephyr', 'Iris', 'Bram'])
    expect(names({ key: 'defeated' })).toEqual(['Iris', 'Bram', 'Zephyr'])
  })

  it('ranks win percentage independently of win count', () => {
    const perfect = recorded('perfect', {
      sides: { p1: { board: ['Aster'], defeated: [] }, p2: { board: [], defeated: [] } },
    })
    expect(summarizeBalance([...games, perfect], { key: 'wins' }).characters[0].name).toBe('Zephyr')
    expect(summarizeBalance([...games, perfect], { key: 'winRate' }).characters[0].name).toBe('Aster')
  })
})

describe('filterSessions', () => {
  const live = session('room-now')
  const archived = session('practice-old', {
    source: 'practice', roomId: null, status: 'archived', archivedAt: NOW,
    players: { p1: 'Cora', p2: 'Des' }, configBadges: ['Secret pile'],
  })
  const sessions = Object.freeze([live, archived])

  it.each([' PRACTICE-OLD ', 'cora', 'DES', 'secret PILE'])('finds an archived session by %j', (q) => {
    expect(filterSessions(sessions, { status: 'all', q })).toEqual([archived])
  })

  it('matches room codes and combines search with status', () => {
    expect(filterSessions(sessions, { status: 'live', q: 'AmBeR' })).toEqual([live])
    expect(filterSessions(sessions, { status: 'archived', q: 'AmBeR' })).toEqual([])
    expect(filterSessions(sessions, { status: 'archived' })).toEqual([archived])
    expect(filterSessions(sessions, { status: 'all', q: ' ' })).toEqual(sessions)
  })
})
