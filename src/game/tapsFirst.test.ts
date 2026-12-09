import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { addTap, flushTaps, NO_TAPS } from './pendingTaps.ts'
import { useLocalGame, type AiChat } from './useLocalGame.ts'
import { aiAfterTaps, type TapControl } from './usePendingTaps.ts'

/** Records, in order, the taps being sent and each request. */
function setup() {
  const calls: string[] = []
  const control: TapControl = {
    beforeAction: () => calls.push('taps'),
    afterAction: (id) => calls.push(`noted ${id}`),
    undo: () => calls.push('undo'),
  }
  const ai: AiChat = { available: true, thinking: null, transcript: [], connected: true, lastResult: null, ask: () => (calls.push('ask'), true) }
  return { calls, control, ai }
}

describe('S3: requests that bypass the board dispatch send waiting taps first', () => {
  it('an AI request', () => {
    const { calls, control, ai } = setup()
    expect(aiAfterTaps(ai, control)!.ask('r1', 'hi', 'pass')).toBe(true)
    expect(calls).toEqual(['taps', 'ask'])
    expect(aiAfterTaps(null, control)).toBeNull()
  })

  it('a practice save to the Hub has a tap flushed before the game renders again', async () => {
    const sent: string[] = []
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      sent.push(init.body as string)
      return Response.json({ ok: true, id: 'practice-id' })
    })
    try {
      const games: ReturnType<typeof useLocalGame>[] = []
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
      const taps = addTap(NO_TAPS, game.state, { kind: 'tracker', trackerId: tracker.id, side: 'shared' }, 1, game.outcomeOf)
      // The board flushes waiting taps when the save menu item is picked.
      flushTaps(taps, game.state, game.dispatch)

      expect(game.state.trackers[0].values.shared).toBe(1)
      expect(await game.saveTable('After the tap')).toMatchObject({ ok: true })
      const { session } = JSON.parse(sent[0])
      expect(session.scenarios[0].scenario).toMatchObject({ name: 'After the tap', trackers: [{ name: 'Round', values: { shared: 2 } }] })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
