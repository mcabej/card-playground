import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGame } from '../../shared/game.ts'
import { scenarioFromState } from '../../shared/scenario.ts'
import { consumePracticeScenario, stagePracticeScenario } from './pendingScenario.ts'

const key = 'playground.pendingScenario'
const scenario = scenarioFromState(createGame([], { mode: 'ownDecks', startEnergy: 2 }, () => 0.5), 'Opening')
if (!scenario) throw new Error('Expected a practice scenario')

describe('pending practice scenario', () => {
  const storage = new Map<string, string>()

  beforeEach(() => {
    storage.clear()
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (name: string) => storage.get(name) ?? null,
        setItem: (name: string, text: string) => storage.set(name, text),
        removeItem: (name: string) => storage.delete(name),
      },
    })
  })

  afterEach(() => {
    consumePracticeScenario()
    vi.unstubAllGlobals()
  })

  it('stages and consumes the latest scenario exactly once', () => {
    stagePracticeScenario(scenario)
    const latest = { ...scenario, name: 'Rematch' }
    stagePracticeScenario(latest)
    expect(storage.get(key)).toBe(JSON.stringify(latest))
    expect(consumePracticeScenario()).toEqual(latest)
    expect(storage.has(key)).toBe(false)
    expect(consumePracticeScenario()).toBeNull()
  })

  it('reads a scenario left in session storage across a reload', () => {
    storage.set(key, JSON.stringify(scenario))
    expect(consumePracticeScenario()).toEqual(scenario)
    expect(storage.has(key)).toBe(false)
  })

  it('falls back to memory when the browser blocks access to session storage', () => {
    vi.stubGlobal('window', {
      get sessionStorage() { throw new Error('Storage blocked') },
    })
    stagePracticeScenario(scenario)
    expect(consumePracticeScenario()).toEqual(scenario)
    expect(consumePracticeScenario()).toBeNull()
  })

  it.each(['{', JSON.stringify({ ...scenario, version: 2 })])('discards invalid staged data', (text) => {
    storage.set(key, text)
    expect(consumePracticeScenario()).toBeNull()
    expect(storage.has(key)).toBe(false)
  })
})
