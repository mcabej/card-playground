import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isPracticeSessionId, parsePracticeArchivePayload, type PracticeArchivePayload } from '../../shared/archive.ts'
import { createGame, MAX_LOG } from '../../shared/game.ts'
import { scenarioFromState } from '../../shared/scenario.ts'
import { stagePracticeScenario } from './pendingScenario.ts'
import { useLocalGame } from './useLocalGame.ts'

function startPractice() {
  let game: ReturnType<typeof useLocalGame> | undefined
  function Practice() {
    game = useLocalGame('p1')
    return null
  }
  renderToStaticMarkup(createElement(Practice))
  if (!game) throw new Error('Expected a practice game')
  return game
}

function archive(game: ReturnType<typeof useLocalGame>) {
  return game.buildSession()
}

/** Answers practice uploads with `reply`, and keeps what each one sent. */
function stubHub(reply: () => Response) {
  const sent: { key: string; revision: number; session: PracticeArchivePayload }[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string))
    return reply()
  })
  return sent
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Practice session archive', () => {
  it('loads and captures a staged scenario only for the next practice game', () => {
    const scenario = scenarioFromState(createGame([], { mode: 'ownDecks', startEnergy: 2 }, () => 0.5), 'Opening')
    if (!scenario) throw new Error('Expected a scenario')
    stagePracticeScenario(scenario)
    const game = startPractice()
    expect(game.state).toMatchObject({ mode: 'ownDecks', startEnergy: 2 })
    expect(archive(game)).toMatchObject({
      gameCount: 2, logs: [{ text: 'loaded the scenario "Opening"', gameNumber: 2, mode: 'ownDecks' }],
    })
    expect(startPractice().state).toMatchObject({ mode: 'sharedPool', startEnergy: 0, log: [] })
  })

  it('keeps logs beyond the on-table window and preserves the session and note IDs across undo', () => {
    const game = startPractice()
    const initial = archive(game)
    expect(isPracticeSessionId(initial.sessionId)).toBe(true)
    game.dispatch({ type: 'addNote', text: 'Undo this one' })
    game.undo()
    game.dispatch({ type: 'addNote', text: 'A second note' })
    for (let i = 0; i < MAX_LOG + 1; i++) game.dispatch({ type: 'flipCoin' })
    const payload = archive(game)
    expect(payload).toMatchObject({ sessionId: initial.sessionId, createdAt: initial.createdAt })
    expect(payload.logs).toHaveLength(MAX_LOG + 3)
    expect(payload.logs.slice(0, 2)).toMatchObject([
      { logId: 1, text: 'Undo this one' }, { logId: 2, text: 'A second note' },
    ])
    expect(parsePracticeArchivePayload(payload).ok).toBe(true)
  })

  it('restores the text of an undone merged line while retaining its initial author', () => {
    const game = startPractice()
    const cardId = game.state.zones.pool[0]
    game.dispatch({ type: 'adjustHp', cardId, delta: -1 })
    const [first] = archive(game).logs
    game.dispatch({ type: 'setName', seat: 'p1', name: 'Ada' })
    game.dispatch({ type: 'adjustHp', cardId, delta: -1 })
    const [merged] = archive(game).logs
    expect(merged.logId).toBe(first.logId)
    expect(merged.text).not.toBe(first.text)
    expect(merged.author).toBe('Player 1')
    game.undo()
    expect(archive(game).logs).toEqual([first])
  })

  it('saves a named snapshot of the table with the whole session, without a passcode', async () => {
    const game = startPractice()
    game.dispatch({ type: 'addNote', text: 'Before the boss fight' })
    const sent = stubHub(() => Response.json({ ok: true, id: game.buildSession().sessionId }))
    expect(await game.saveTable('  Before the boss  ')).toEqual({ ok: true, sessionId: game.buildSession().sessionId })
    expect(sent).toHaveLength(1)
    const { session, revision } = sent[0]
    expect(revision).toBe(1)
    expect(session.logs).toMatchObject([{ text: 'Before the boss fight' }])
    expect(session.scenarios).toMatchObject([{ info: { name: 'Before the boss' }, scenario: { name: 'Before the boss', mode: 'sharedPool' } }])
    expect(parsePracticeArchivePayload(session).ok).toBe(true)
    // Each save is a newer upload than the one before.
    await game.saveTable('Again')
    expect(sent[1].revision).toBe(2)
  })

  it('refuses a blank name before sending, and says when the Hub deleted the game', async () => {
    const game = startPractice()
    const sent = stubHub(() => Response.json({ ok: true, id: 'x', deleted: true }))
    expect(await game.saveTable(' ')).toEqual({ ok: false, error: 'Give the table a name.' })
    expect(sent).toHaveLength(0)
    expect(await game.saveTable('Table')).toMatchObject({ ok: false, error: expect.stringContaining('deleted in the Playtest Hub') })
    // It stays deleted: nothing more is sent.
    expect(await game.saveTable('Table')).toMatchObject({ ok: false })
    expect(sent).toHaveLength(1)
  })
})
