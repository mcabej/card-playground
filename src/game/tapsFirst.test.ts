import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Scenario } from '../../shared/scenario.ts'
import { addTap, flushTaps, NO_TAPS } from './pendingTaps.ts'
import type { SavedScenarios } from './savedScenarios.ts'
import { useLocalGame, type AiChat, type GameApi } from './useLocalGame.ts'
import { aiAfterTaps, scenariosAfterTaps, type TapControl } from './usePendingTaps.ts'

/** Records, in order, the taps being sent and each request. */
function setup() {
  const calls: string[] = []
  const control: TapControl = {
    beforeAction: () => calls.push('taps'),
    afterAction: (id) => calls.push(`noted ${id}`),
    undo: () => calls.push('undo'),
  }
  const ai: AiChat = { available: true, thinking: null, transcript: [], connected: true, lastResult: null, ask: () => (calls.push('ask'), true) }
  const scenarios = {
    list: [],
    save: () => (calls.push('save'), 1),
    load: () => (calls.push('load'), 2),
    rename: () => (calls.push('rename'), 3),
    remove: () => (calls.push('remove'), 4),
    loadFile: () => (calls.push('loadFile'), 7),
    exportFile: null,
    result: null,
  } as unknown as SavedScenarios
  return { calls, control, ai, scenarios }
}

describe('S3: requests that bypass the board dispatch send waiting taps first', () => {
  it('an AI request', () => {
    const { calls, control, ai } = setup()
    expect(aiAfterTaps(ai, control)!.ask('r1', 'hi', 'pass')).toBe(true)
    expect(calls).toEqual(['taps', 'ask'])
    expect(aiAfterTaps(null, control)).toBeNull()
  })

  it('a save, a saved-scenario load and a file load; the file load is the latest move for Undo', () => {
    const { calls, control, scenarios } = setup()
    const wrapped = scenariosAfterTaps(scenarios, control)
    expect(wrapped.save('A')).toBe(1)
    expect(wrapped.load('id', 'A')).toBe(2)
    expect(wrapped.loadFile({} as Scenario)).toBe(7)
    expect(calls).toEqual(['taps', 'save', 'taps', 'load', 'taps', 'loadFile', 'noted 7'])
  })

  it('saves a tap flushed in the same call before the practice game renders again', () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    })
    try {
      const games: GameApi[] = []
      function Practice() {
        const game = useLocalGame('p1')
        if (game.state.trackers.length === 0) game.dispatch({ type: 'addTracker', name: 'Round', scope: 'shared', start: 1 })
        games.push(game)
        return null
      }
      renderToStaticMarkup(createElement(Practice))
      const game = games.at(-1)
      const tracker = game?.state.trackers[0]
      if (!game || !tracker) throw new Error('Practice game with a tracker did not render')
      const { control } = setup()
      const taps = addTap(NO_TAPS, game.state, { kind: 'tracker', trackerId: tracker.id, side: 'shared' }, 1, game.outcomeOf)
      const scenarios = scenariosAfterTaps(game.scenarios, {
        ...control,
        beforeAction() {
          flushTaps(taps, game.state, game.dispatch)
        },
      })

      expect(scenarios.save('After the tap')).toBe(1)
      expect(game.state.trackers[0].values.shared).toBe(1)
      const saved = [...storage.values()].map((text) => JSON.parse(text)).find((value) => value.name === 'After the tap')
      expect(saved).toMatchObject({ trackers: [{ name: 'Round', values: { shared: 2 } }] })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('leaves rename and delete alone: they don\'t touch the table', () => {
    const { calls, control, scenarios } = setup()
    const wrapped = scenariosAfterTaps(scenarios, control)
    wrapped.rename('id', 'B')
    wrapped.remove('id', 'B')
    expect(calls).toEqual(['rename', 'remove'])
  })
})
