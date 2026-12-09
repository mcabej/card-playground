import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGame } from '../../shared/game.ts'
import { scenarioFromState } from '../../shared/scenario.ts'
import { forgetBrowserScenarios, readBrowserScenarios } from './savedScenarios.ts'

function stubStorage(entries: Record<string, string>) {
  const storage = new Map(Object.entries(entries))
  vi.stubGlobal('window', {
    localStorage: {
      get length() {
        return storage.size
      },
      key: (index: number) => [...storage.keys()][index] ?? null,
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => storage.delete(key),
    },
  })
  return storage
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('tables saved in the browser by an older version', () => {
  const scenario = scenarioFromState(createGame([], { mode: 'ownDecks' }, () => 0.5), 'Old name')!
  const list = [
    { id: 'sc-aaaaaaaa1111', name: 'Opening', savedAt: 1 },
    { id: 'sc-bbbbbbbb2222', name: 'Broken', savedAt: 2 },
  ]

  it('reads the ones that still read as a scenario, under their listed name', () => {
    stubStorage({
      'playground.scenarios': JSON.stringify(list),
      'playground.scenario.sc-aaaaaaaa1111': JSON.stringify(scenario),
      'playground.scenario.sc-bbbbbbbb2222': '{not json',
    })
    expect(readBrowserScenarios()).toEqual([{ info: list[0], scenario: { ...scenario, name: 'Opening' } }])
  })

  it('removes them, and nothing else, once the Hub has them', () => {
    const storage = stubStorage({
      'playground.scenarios': JSON.stringify(list),
      'playground.scenario.sc-aaaaaaaa1111': JSON.stringify(scenario),
      'playground.name': 'Ada',
    })
    forgetBrowserScenarios()
    expect([...storage.keys()]).toEqual(['playground.name'])
    expect(readBrowserScenarios()).toEqual([])
  })

  it('reads none where the browser blocks storage', () => {
    vi.stubGlobal('window', {})
    expect(readBrowserScenarios()).toEqual([])
    expect(() => forgetBrowserScenarios()).not.toThrow()
  })
})
