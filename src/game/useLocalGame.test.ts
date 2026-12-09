import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { isPracticeSessionId, parsePracticeArchivePayload } from '../../shared/archive.ts'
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

describe('Practice session archive', () => {
  it('loads and captures a staged scenario only for the next practice game', () => {
    const scenario = scenarioFromState(createGame([], { mode: 'ownDecks', startEnergy: 2 }, () => 0.5), 'Opening')
    if (!scenario) throw new Error('Expected a scenario')
    stagePracticeScenario(scenario)
    const game = startPractice()
    expect(game.state).toMatchObject({ mode: 'ownDecks', startEnergy: 2 })
    expect(game.buildPracticeArchive(false)).toMatchObject({
      gameCount: 2, logs: [{ text: 'loaded the scenario "Opening"', gameNumber: 2, mode: 'ownDecks' }],
    })
    expect(startPractice().state).toMatchObject({ mode: 'sharedPool', startEnergy: 0, log: [] })
  })

  it('keeps logs beyond the on-table window and preserves the session and note IDs across undo', () => {
    const game = startPractice()
    const initial = game.buildPracticeArchive(false)
    expect(isPracticeSessionId(initial.sessionId)).toBe(true)
    game.dispatch({ type: 'addNote', text: 'Undo this one' })
    game.undo()
    game.dispatch({ type: 'addNote', text: 'A second note' })
    for (let i = 0; i < MAX_LOG + 1; i++) game.dispatch({ type: 'flipCoin' })
    const payload = game.buildPracticeArchive(false)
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
    const [first] = game.buildPracticeArchive(false).logs
    game.dispatch({ type: 'setName', seat: 'p1', name: 'Ada' })
    game.dispatch({ type: 'adjustHp', cardId, delta: -1 })
    const [merged] = game.buildPracticeArchive(false).logs
    expect(merged.logId).toBe(first.logId)
    expect(merged.text).not.toBe(first.text)
    expect(merged.author).toBe('Player 1')
    game.undo()
    expect(game.buildPracticeArchive(false).logs).toEqual([first])
  })
})
