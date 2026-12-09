import { useCallback, useRef, useState } from 'react'
import type { Action, GameState } from '../../shared/game.ts'
import {
  addSaved,
  checkNewSaved,
  findConfirmed,
  readSavedList,
  removeSaved,
  renameSaved,
  SAVED_DONE,
  SAVED_GONE,
  newSavedScenarioId,
  type SavedListChange,
  type SavedScenarioInfo,
} from '../../shared/savedScenarios.ts'
import { parseScenario, scenarioFileName, scenarioFromState, type Scenario } from '../../shared/scenario.ts'
import { busyOf, clearResult, errorOf, NO_REQUESTS, refuse, settle, type ScenarioRequestResult, type ScenarioRequests } from './scenarioRequests.ts'

// Practice mode's saved scenarios, in this browser only. The list (names and dates) has one key and
// each scenario's contents another, so showing the list never reads every scenario. Storage can be
// blocked (private browsing) or full, so every access is wrapped, and the screen still works without it.

const LIST_KEY = 'playground.scenarios'
const CONTENT_PREFIX = 'playground.scenario.'

/** The saved scenarios, wherever they are kept. The screen uses only this. */
export interface SavedScenarios {
  /** Newest first. Names and dates only. */
  list: SavedScenarioInfo[]
  /**
   * Saves the whole table under a name. Each of save, load, rename and remove returns the request's
   * number, which `result.id` carries once it has ended, or null when nothing was started:
   * - while a request waits (`busy`): nothing is sent and nothing changes; `result` stays null;
   * - otherwise, refused before sending (a bad name, no connection): `result` says why, under a number of its own.
   */
  save: (name: string) => number | null
  /**
   * Replaces the table with a saved scenario, as this player's move (it can be undone). `name` is the
   * name the player confirmed: it is refused if the scenario has been renamed since. So is remove's.
   */
  load: (id: string, name?: string) => number | null
  rename: (id: string, name: string) => number | null
  remove: (id: string, name?: string) => number | null
  /**
   * Loads a scenario read from a file (see parseScenarioFile), as this player's move. Not a numbered
   * request: it clears `result` and returns the action's number for GameApi.outcomeOf, or null when it
   * could not be sent (then `result` says why).
   */
  loadFile: (scenario: Scenario) => number | null
  /** Downloads a saved scenario as a file. Null in a room: a room's scenarios hold both players' hidden cards. */
  exportFile: ((id: string) => void) | null
  /**
   * How the latest request ended: what was done, or why not, in plain words. Null from the moment a
   * request starts until it ends, whatever is called meanwhile. In a room, a request the room doesn't
   * answer within REQUEST_TIMEOUT_MS, or whose connection drops first, ends with ok false and NO_ANSWER.
   */
  result: ScenarioRequestResult | null
  /** `result`'s message when it failed, else null. Kept for screens that only show refusals. */
  error: string | null
  /** True while a request waits for the room's answer. Always false in practice mode, which answers at once. */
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

const NO_STORAGE = 'This browser would not save it. Private browsing can block saving, or its storage is full: delete a saved scenario, or export one as a file.'

function readList(): SavedScenarioInfo[] {
  try {
    return readSavedList(JSON.parse(window.localStorage.getItem(LIST_KEY) ?? '[]'))
  } catch {
    return []
  }
}

/** False when the browser would not store it. */
function write(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function forget(key: string) {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // Blocked storage keeps nothing anyway.
  }
}

/** A saved scenario's contents, checked again, or null when they are gone or no longer read as one. */
function readContent(id: string): Scenario | null {
  try {
    const text = window.localStorage.getItem(CONTENT_PREFIX + id)
    return text === null ? null : parseScenario(JSON.parse(text))
  } catch {
    return null
  }
}

export function readLocalSavedScenarios(): { info: SavedScenarioInfo; scenario: Scenario }[] {
  return readList().flatMap((info) => {
    const scenario = readContent(info.id)
    return scenario ? [{ info, scenario: { ...scenario, name: info.name } }] : []
  })
}

function download(scenario: Scenario) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(scenario, null, 2)], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = scenarioFileName(scenario.name)
  document.body.append(link)
  link.click()
  link.remove()
  // Safari reads the file after the click returns, and iPad Safari asks before downloading, so free it much later.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Practice mode's saved scenarios. Read the whole game at save time, after any waiting taps flush. */
export function useLocalScenarios(readState: () => GameState, dispatch: (action: Action) => number | null): SavedScenarios {
  const [list, setList] = useState(readList)
  const { requests, ref, update } = useScenarioRequests()

  /** Answered at once: the request's number when it worked, else null, with the reason in `result`. */
  const done = useCallback(
    (message: string) => {
      const settled = settle(ref.current, true, message)
      update(settled.requests)
      return settled.id
    },
    [ref, update],
  )
  const refused = useCallback(
    (message: string) => {
      update(refuse(ref.current, message))
      return null
    },
    [ref, update],
  )

  /** Stores a changed list. Read again first by the caller, so a change made in another tab meanwhile isn't lost. */
  const commit = useCallback(
    (change: SavedListChange, message: string, after?: () => void) => {
      if (!change.ok) return refused(change.error)
      if (!write(LIST_KEY, change.list)) return refused(NO_STORAGE)
      after?.()
      setList(change.list)
      return done(message)
    },
    [done, refused],
  )

  const save = useCallback(
    (name: string) => {
      const current = readList()
      const checked = checkNewSaved(current, name)
      if (!checked.ok) return refused(checked.error)
      const scenario = scenarioFromState(readState(), checked.name)
      if (!scenario) return refused('This table could not be saved as a scenario.')
      const info: SavedScenarioInfo = { id: newSavedScenarioId(), name: checked.name, savedAt: Date.now() }
      const added = addSaved(current, info)
      if (!added.ok) return refused(added.error)
      // Contents first: a list entry must never point at nothing.
      if (!write(CONTENT_PREFIX + info.id, scenario)) return refused(NO_STORAGE)
      if (!write(LIST_KEY, added.list)) {
        forget(CONTENT_PREFIX + info.id)
        return refused(NO_STORAGE)
      }
      setList(added.list)
      return done(SAVED_DONE.saved(info.name))
    },
    [readState, done, refused],
  )

  const load = useCallback(
    (id: string, name?: string) => {
      const current = readList()
      setList(current)
      // Another tab may have renamed it since the player confirmed.
      const found = findConfirmed(current, id, name, 'Load')
      if (!found.ok) return refused(found.error)
      const info = found.info
      const scenario = readContent(id)
      if (!scenario) return refused('This saved scenario can no longer be loaded. Delete it and save it again.')
      // Under its name in the list, which a rename may have changed since it was saved.
      dispatch({ type: 'loadScenario', scenario: { ...scenario, name: info.name } })
      return done(SAVED_DONE.loaded(info.name))
    },
    [dispatch, done, refused],
  )

  const rename = useCallback(
    (id: string, name: string) => {
      const change = renameSaved(readList(), id, name)
      const renamed = change.ok ? change.list.find((saved) => saved.id === id)!.name : ''
      return commit(change, SAVED_DONE.renamed(renamed))
    },
    [commit],
  )

  // The list first, then the contents: a failed write leaves an unlisted file, never a listed hole.
  const remove = useCallback(
    (id: string, name?: string) => {
      const current = readList()
      const found = findConfirmed(current, id, name, 'Delete')
      if (!found.ok) {
        setList(current)
        return refused(found.error)
      }
      return commit(removeSaved(current, id), SAVED_DONE.deleted(found.info.name), () => forget(CONTENT_PREFIX + id))
    },
    [commit, refused],
  )

  const loadFile = useCallback(
    (scenario: Scenario) => {
      const id = dispatch({ type: 'loadScenario', scenario })
      update(clearResult(ref.current))
      return id
    },
    [dispatch, ref, update],
  )

  const exportFile = useCallback(
    (id: string) => {
      const info = readList().find((saved) => saved.id === id)
      if (!info) return void refused(SAVED_GONE)
      const scenario = readContent(id)
      if (!scenario) return void refused('This saved scenario can no longer be read. Delete it and save it again.')
      download({ ...scenario, name: info.name })
      update(clearResult(ref.current))
    },
    [ref, update, refused],
  )

  return { list, save, load, rename, remove, loadFile, exportFile, result: requests.result, error: errorOf(requests), busy: busyOf(requests) }
}
