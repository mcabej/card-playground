import { describe, expect, it } from 'vitest'
import {
  archiveLogEntry, EMPTY_PRACTICE_ARCHIVE, extractConfigSnapshot, formatNotesMarkdown, formatSessionMarkdown,
  MAX_PRACTICE_ARCHIVE_LOGS, parsePracticeArchivePayload, summarizeConfig, type ArchivedNote, type PracticeArchivePayload, type SessionDetail,
} from './archive.ts'
import { applyAction, createGame, LOG_LINE_MAX, MAX_RESULTS, PLAYER_NAME_MAX, type CharacterDef } from './game.ts'
import { MAX_SAVED_SCENARIOS } from './savedScenarios.ts'
import { scenarioFromState } from './scenario.ts'

const character: CharacterDef = {
  id: 'mage', name: 'Mira', role: 'Mage', hp: 8, trait: 'Starts with a shield',
  abilities: [{ name: 'Spark', cost: 2, text: 'Deal 1 damage' }],
  art: 'unused-image.png',
}
const at = Date.UTC(2026, 11, 9, 10)
const makeGame = () => createGame([structuredClone(character)], { mode: 'sharedPool' }, () => 0.5)

function makePracticePayload(): PracticeArchivePayload {
  let state = makeGame()
  state = applyAction(state, { type: 'addMarkerType', name: 'Shield', kind: 'counter' }, { seat: 'p1', now: at, random: () => 0.5 })
  state = applyAction(state, { type: 'addTracker', name: 'Score', scope: 'shared', start: -2 }, { seat: 'p1', now: at, random: () => 0.5 })
  state = applyAction(state, { type: 'startTurns', first: 'p2' }, { seat: 'p1', now: at, random: () => 0.5 })
  state = applyAction(state, { type: 'addNote', text: 'Mira felt strong.' }, { seat: 'p2', now: at + 1, random: () => 0.5 })
  state = applyAction(state, { type: 'recordResult', winner: 'p2' }, { seat: 'p2', now: at + 2, random: () => 0.5 })
  const scenario = scenarioFromState(state, 'Opening')
  if (!scenario) throw new Error('Expected a full scenario')
  return {
    sessionId: 'practice-abc12345', createdAt: at, gameCount: 1,
    players: { p1: 'Player 1', p2: 'Player 2' }, config: extractConfigSnapshot(state),
    logs: state.log.map((entry) => archiveLogEntry(state, entry)), results: state.results,
    scenarios: [{ info: { id: 'sc-opening1', name: 'Opening', savedAt: at }, scenario }],
  }
}

describe('practice archive payload', () => {
  it('round trips the table setup, log context, results, and saved scenarios', () => {
    const payload = makePracticePayload()
    expect(parsePracticeArchivePayload(payload)).toEqual({ ok: true, payload })
    expect(payload.logs.find(({ note }) => note)).toMatchObject({
      author: 'Player 2', seat: 'p2', turn: 1, gameNumber: 1, mode: 'sharedPool', configBadges: ['Take turns', '1 marker type', '1 tracker'],
    })
  })

  it('cleans names and discards unrecognized fields', () => {
    const payload = makePracticePayload()
    const players = { p1: '  Ada\n Example\u0000  ', p2: 'x'.repeat(PLAYER_NAME_MAX + 2) }
    const config = { ...payload.config, characters: [{ ...payload.config.characters[0], art: 'ignore' }] }
    const result = parsePracticeArchivePayload({ ...payload, players, config, roomId: 'table1', status: 'live' })
    expect(result).toEqual({
      ok: true,
      payload: { ...payload, players: { p1: 'Ada Example', p2: 'x'.repeat(PLAYER_NAME_MAX) } },
    })
  })

  it('keeps a practice AI chat, rebuilt from the fields a chat has, and refuses a malformed one', () => {
    const payload = makePracticePayload()
    const question = { id: 1, at: 5, seat: 'p1' as const, from: 'player' as const, text: 'Add a healer', requestId: 'req-heal-001' }
    const reply = {
      id: 2, at: 6, seat: 'p1' as const, from: 'ai' as const, text: 'Added a healer.', requestId: 'req-heal-001',
      changed: true as const, lastLog: { id: 9, at: 6 },
    }
    expect(parsePracticeArchivePayload({ ...payload, transcript: [question, { ...reply, extra: 'dropped' }] }))
      .toEqual({ ok: true, payload: { ...payload, transcript: [question, reply] } })
    // A chat alone is enough to log a session.
    expect(parsePracticeArchivePayload({ ...payload, logs: [], results: [], scenarios: undefined, transcript: [question] }).ok).toBe(true)
    expect(parsePracticeArchivePayload({ ...payload, transcript: [{ ...question, from: 'someone' }] }).ok).toBe(false)
    expect(parsePracticeArchivePayload({ ...payload, transcript: [question, { ...question }] }).ok).toBe(false)
    expect(parsePracticeArchivePayload({ ...payload, transcript: [{ ...question, text: 'x'.repeat(501) }] }).ok).toBe(false)
  })

  it('accepts result-only and scenario-only sessions and explains an empty save', () => {
    const payload = makePracticePayload()
    expect(parsePracticeArchivePayload({ ...payload, logs: [], scenarios: undefined }).ok).toBe(true)
    expect(parsePracticeArchivePayload({ ...payload, logs: [], results: [] }).ok).toBe(true)
    expect(parsePracticeArchivePayload({ ...payload, logs: [], results: [], scenarios: [] })).toEqual({ ok: false, error: EMPTY_PRACTICE_ARCHIVE })
  })

  it.each([
    { sessionId: 'sess-could-overwrite-room' },
    { createdAt: Infinity },
    { createdAt: 8.65e15 },
    { players: { p1: 'Ada', p2: [] } },
    { gameCount: 1.5 },
    { gameCount: 0 },
  ])('rejects invalid session metadata %j', (fields) => {
    expect(parsePracticeArchivePayload({ ...makePracticePayload(), ...fields }).ok).toBe(false)
  })

  it.each([
    { mode: 'pool' },
    { screenSync: 'unknown' },
    { settings: { slotsPerRow: 3 } },
    { rules: { boardLimit: 'yes' } },
    { zoneNames: {} },
    { piles: {} },
    { characters: [{ id: 'mage', name: 'Mira', hp: 1000 }] },
    { markerTypes: [{ id: 'mk-1', name: 'Shield', kind: 'counter', color: 99 }] },
    { trackers: [{ name: 'Score', scope: 'shared', start: 0, values: { shared: 1 } }] },
    { trackers: [{ id: 'tr-1', name: 'Score', scope: 'shared', start: 0, values: { shared: -1000 } }] },
    { trackers: [{ id: 'tr-1', name: 'Score', scope: 'shared', start: 0, values: { p1: 2 } }] },
  ])('rejects invalid table setup %j', (fields) => {
    const payload = makePracticePayload()
    expect(parsePracticeArchivePayload({ ...payload, config: { ...payload.config, ...fields } })).toMatchObject({
      ok: false, error: expect.stringMatching(/practice (table setup|tracker)/),
    })
  })

  it.each([
    { logId: 0 }, { at: NaN }, { seat: 'p3' }, { author: [] }, { text: ' '.repeat(8) },
    { text: 'x'.repeat(LOG_LINE_MAX + 1) }, { mode: 'custom' }, { configBadges: ['Valid', 7] },
    { note: false }, { turn: 0 }, { gameNumber: -1 },
  ])('rejects malformed log fields %j', (fields) => {
    const payload = makePracticePayload()
    expect(parsePracticeArchivePayload({ ...payload, logs: [{ ...payload.logs[0], ...fields }] })).toEqual({
      ok: false, error: 'Invalid practice log line 1.',
    })
  })

  it('rejects duplicate log and result IDs and invalid result data', () => {
    const payload = makePracticePayload()
    const [log] = payload.logs
    const [result] = payload.results
    expect(parsePracticeArchivePayload({ ...payload, logs: [log, log] }).ok).toBe(false)
    for (const results of [
      [result, result],
      [{ ...result, winner: 'p3' }],
      [{ ...result, n: -1 }],
      [{ ...result, sides: { p1: { board: [9], defeated: [] }, p2: result.sides.p2 } }],
    ]) {
      expect(parsePracticeArchivePayload({ ...payload, results }).ok).toBe(false)
    }
  })

  it('checks saved scenario IDs, metadata, and contents', () => {
    const payload = makePracticePayload()
    const [entry] = payload.scenarios ?? []
    for (const scenarios of [
      null,
      [entry, entry],
      [{ ...entry, info: { ...entry.info, id: 'bad' } }],
      [{ ...entry, info: { ...entry.info, savedAt: -1 } }],
      [{ ...entry, info: { ...entry.info, by: 'p3' } }],
      [{ ...entry, scenario: { ...entry.scenario, version: 50 } }],
    ]) {
      expect(parsePracticeArchivePayload({ ...payload, scenarios }).ok).toBe(false)
    }
    const renamed = { ...entry, info: { ...entry.info, name: 'Renamed' } }
    expect(parsePracticeArchivePayload({ ...payload, scenarios: [renamed] })).toMatchObject({
      ok: true, payload: { scenarios: [{ scenario: { name: 'Renamed' } }] },
    })
  })

  it('rejects oversized collections before reading their entries', () => {
    const payload = makePracticePayload()
    expect(parsePracticeArchivePayload({ ...payload, logs: Array(MAX_PRACTICE_ARCHIVE_LOGS + 1) })).toMatchObject({
      ok: false, error: expect.stringContaining(String(MAX_PRACTICE_ARCHIVE_LOGS)),
    })
    expect(parsePracticeArchivePayload({ ...payload, results: Array(MAX_RESULTS + 1) })).toMatchObject({
      ok: false, error: expect.stringContaining(String(MAX_RESULTS)),
    })
    expect(parsePracticeArchivePayload({ ...payload, scenarios: Array(MAX_SAVED_SCENARIOS + 1) })).toMatchObject({
      ok: false, error: expect.stringContaining(String(MAX_SAVED_SCENARIOS)),
    })
  })
})

describe('archive config', () => {
  it('captures all settings and clones rules, piles, trackers and character abilities', () => {
    const state = makeGame()
    state.zoneNames.pile1 = 'Sideboard'
    state.piles.pile1 = { on: true, secret: true }
    state.markerTypes = [{ id: 'shield', name: 'Shield', color: 0, kind: 'counter' }]
    state.trackers = [{ id: 'score', name: 'Score', scope: 'shared', start: 2, values: { shared: 3 } }]
    state.rules.defeatAtZero = true
    state.screenSync = 'separate'
    const config = extractConfigSnapshot(state)

    expect(config.settings).toEqual({ slotsPerRow: 5, boardLimit: 5, teamSize: null, startEnergy: 0, rowCount: 2, turnEnergy: 0 })
    expect(config).toMatchObject({
      mode: 'sharedPool',
      screenSync: 'separate',
      zoneNames: { pile1: 'Sideboard' },
      piles: { pile1: { on: true, secret: true } },
      markerTypes: state.markerTypes,
      trackers: state.trackers,
      characters: [{ id: 'mage', name: 'Mira', role: 'Mage', hp: 8, abilities: [{ name: 'Spark' }] }],
    })
    expect(config.characters[0]).not.toHaveProperty('art')
    state.defs.mage.abilities[0].cost = 8
    state.rules.defeatAtZero = false
    state.piles.pile1.secret = false
    state.trackers[0].values.shared = 4
    expect(config.characters[0].abilities[0].cost).toBe(2)
    expect(config.rules.defeatAtZero).toBe(true)
    expect(config.piles.pile1.secret).toBe(true)
    expect(config.trackers[0].values.shared).toBe(3)
  })

  it('starts with the draft mode and lists changed settings, rules and enabled components', () => {
    expect(summarizeConfig(extractConfigSnapshot(makeGame()))).toEqual(['Take turns'])
    const config = extractConfigSnapshot(makeGame())
    config.mode = 'ownDecks'
    config.settings = { slotsPerRow: 1, boardLimit: 7, teamSize: 4, startEnergy: 1, rowCount: 3, turnEnergy: 2 }
    config.rules = { ...config.rules, boardLimit: false, defeatAtZero: true }
    config.piles.pile1 = { on: true, secret: true }
    config.zoneNames.pile1 = 'Sideboard'
    config.markerTypes = [{ id: 'shield', name: 'Shield', color: 0, kind: 'counter' }]
    config.trackers = [1, 2].map((i) => ({ id: String(i), name: 'Score', scope: 'shared', start: 0, values: {} }))

    expect(summarizeConfig(config)).toEqual([
      'Own deck', 'No board limit', 'Defeat at 0 HP', '1 slot/row', '7 on board',
      'Teams of 4', '1 starting energy', '2 energy/turn', '3 rows', 'Sideboard (secret)', '1 marker type', '2 trackers',
    ])
  })

  it('captures the full log line with the author and context at the time of the move', () => {
    const state = makeGame()
    state.players.p2.name = 'Kim'
    state.turnMarker = { seat: 'p2', number: 3 }
    state.gameNumber = 2
    expect(archiveLogEntry(state, { id: 8, at, seat: 'p2', text: 'drew Mira', publicText: 'drew a card' })).toEqual({
      logId: 8, at, seat: 'p2', author: 'Kim', text: 'drew Mira', turn: 3, gameNumber: 2, mode: 'sharedPool', configBadges: ['Take turns'],
    })
  })
})

const note: ArchivedNote = {
  id: 'sess-1:2', sessionId: 'sess-1', roomId: 'table1', source: 'room', logId: 2, at: at + 1000,
  seat: 'p1', author: 'Ada', text: 'Spark felt *too strong*', turn: 3, gameNumber: 1, mode: 'sharedPool',
  configBadges: ['Take turns', 'Defeat at 0 HP'],
}

describe('archive Markdown', () => {
  it('exports filtered notes with their session and recorded context', () => {
    const practiceNote: ArchivedNote = { ...note, sessionId: 'practice-1', roomId: null, source: 'practice', turn: null }
    expect(formatNotesMarkdown([note, practiceNote])).toBe([
      '# Playtest notes', '',
      '- 2026-12-09 10:00:01 UTC · Ada · game 1 · turn 3 · Room table1 · sess-1 · Take turns, Defeat at 0 HP',
      '  Spark felt \\*too strong\\*',
      '- 2026-12-09 10:00:01 UTC · Ada · game 1 · Practice · practice-1 · Take turns, Defeat at 0 HP',
      '  Spark felt \\*too strong\\*',
      '',
    ].join('\n'))
    expect(formatNotesMarkdown([])).toBe('# Playtest notes\n\nNo playtest notes.\n')
  })

  it('exports setup, roster, notes, results, the AI exchange and the full game log in order', () => {
    const config = extractConfigSnapshot(makeGame())
    config.rules.defeatAtZero = true
    config.settings.turnEnergy = 2
    const detail: SessionDetail = {
      id: 'sess-1', roomId: 'table1', source: 'room', status: 'archived',
      createdAt: at, updatedAt: at + 3000, archivedAt: at + 3000, players: { p1: 'Ada', p2: 'Kim' },
      mode: config.mode, configBadges: summarizeConfig(config), config,
      gameCount: 1, noteCount: 1, resultCount: 1, scenarioCount: 0, logCount: 2, aiCount: 2, notes: [note],
      logs: [
        { logId: 1, at, seat: 'p1', author: 'Ada', text: 'drew Mira <secret>', turn: null, gameNumber: 1 },
        { logId: 2, at: note.at, seat: 'p1', author: 'Ada', text: note.text, note: true, turn: 3, gameNumber: 1 },
      ],
      results: [{
        n: 1, at: at + 2000, winner: 'p1', mode: 'sharedPool', names: { p1: 'Ada', p2: 'Kim' }, turn: 3,
        sides: { p1: { board: ['Mira'], defeated: [] }, p2: { board: [], defeated: ['Jon'] } },
      }],
      aiTranscript: [
        { id: 1, at, seat: 'p1', from: 'player', text: 'Review Spark' },
        { id: 2, at: at + 1000, seat: 'p1', from: 'ai', text: 'Try these changes\n# 1 energy', notMade: 'No changes applied.' },
      ],
      scenarios: [],
    }

    const markdown = formatSessionMarkdown(detail)
    expect(markdown).toContain('# Playtest session · Room table1')
    expect(markdown).toContain('- Archived · 2026-12-09 10:00:03 UTC')
    expect(markdown).toContain('- Defeat at 0 HP · On')
    expect(markdown).toContain('- Energy each turn · 2')
    expect(markdown).toContain('**Mira** · Mage · 8 HP')
    expect(markdown).toContain('Spark · 2 energy · Deal 1 damage')
    expect(markdown).toContain('turn 3 · Take turns, Defeat at 0 HP')
    expect(markdown).toContain('Ada won · Take turns · turn 3')
    expect(markdown).toContain('Kim · board empty · defeated Jon')
    expect(markdown).toContain('Ada asked\n  > Review Spark')
    expect(markdown).toContain('AI replied to Ada\n  > Try these changes\n  > \\# 1 energy\n  > \n  > No changes applied.')
    const log = markdown.split('## Game log')[1]
    expect(log).toContain('drew Mira &lt;secret&gt;')
    expect(log.indexOf('drew Mira')).toBeLessThan(log.indexOf('Note · Spark'))
  })
})
