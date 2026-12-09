import { useCallback, useRef, useState } from 'react'
import { readSavedList, type SavedScenarioInfo } from '../../shared/savedScenarios.ts'
import { parseScenario, type Scenario } from '../../shared/scenario.ts'
import { NO_REQUESTS, type ScenarioRequestResult, type ScenarioRequests } from './scenarioRequests.ts'

/** Saving a snapshot of a room's table. The room sends it on to the Playtest Hub. */
export interface RoomSaves {
  /**
   * Saves the whole table under a name. Returns the request's number, which `result.id` carries once
   * it has ended, or null when nothing was sent (a request is still waiting, a bad name, no connection).
   */
  save: (name: string) => number | null
  /** How the latest request ended, in plain words. Null while one waits, and before any. */
  result: ScenarioRequestResult | null
  /** True while a request waits for the room's answer. */
  busy: boolean
}

/**
 * The requests' state, in a ref too, so a call can return its number and see a request still
 * waiting at once, before React renders again.
 */
export function useScenarioRequests() {
  const ref = useRef<ScenarioRequests>(NO_REQUESTS)
  const [requests, setRequests] = useState<ScenarioRequests>(NO_REQUESTS)
  const update = useCallback((next: ScenarioRequests) => {
    ref.current = next
    setRequests(next)
  }, [])
  return { requests, ref, update }
}

// Practice mode used to keep saved tables in this browser. They can't be loaded from the game any
// more, so the next save to the Playtest Hub takes them along, and they are then removed from here.

const LIST_KEY = 'playground.scenarios'
const CONTENT_PREFIX = 'playground.scenario.'

/** Tables saved in this browser by an older version, with contents that still read as a scenario. */
export function readBrowserScenarios(): { info: SavedScenarioInfo; scenario: Scenario }[] {
  return readSavedList(readJson(LIST_KEY)).flatMap((info) => {
    const scenario = parseScenario(readJson(CONTENT_PREFIX + info.id))
    return scenario ? [{ info, scenario: { ...scenario, name: info.name } }] : []
  })
}

function readJson(key: string): unknown {
  try {
    const text = window.localStorage.getItem(key)
    return text === null ? null : JSON.parse(text)
  } catch {
    return null
  }
}

/** Removes the tables saved in this browser, once the Playtest Hub has them. */
export function forgetBrowserScenarios(): void {
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, index) => window.localStorage.key(index))
    for (const key of keys) {
      if (key === LIST_KEY || key?.startsWith(CONTENT_PREFIX)) window.localStorage.removeItem(key)
    }
  } catch {
    // Blocked storage keeps nothing anyway.
  }
}
