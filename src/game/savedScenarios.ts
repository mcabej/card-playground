import { useCallback, useState } from 'react'
import type { Action, GameState } from '../../shared/game.ts'
import {
  addSaved,
  checkNewSaved,
  readSavedList,
  removeSaved,
  renameSaved,
  SAVED_GONE,
  newSavedScenarioId,
  type SavedListChange,
  type SavedScenarioInfo,
} from '../../shared/savedScenarios.ts'
import { parseScenario, scenarioFileName, scenarioFromState, type Scenario } from '../../shared/scenario.ts'

// Practice mode's saved scenarios, in this browser only. The list (names and dates) has one key and
// each scenario's contents another, so showing the list never reads every scenario. Storage can be
// blocked (private browsing) or full, so every access is wrapped, and the screen still works without it.

const LIST_KEY = 'playground.scenarios'
const CONTENT_PREFIX = 'playground.scenario.'

/** The saved scenarios, wherever they are kept. The screen uses only this. */
export interface SavedScenarios {
  /** Newest first. Names and dates only. */
  list: SavedScenarioInfo[]
  /** Saves the whole table under a name. */
  save: (name: string) => void
  /** Replaces the table with a saved scenario, as this player's move (it can be undone). */
  load: (id: string) => void
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  /** Loads a scenario read from a file (see parseScenarioFile), as this player's move. */
  loadFile: (scenario: Scenario) => void
  /** Downloads a saved scenario as a file. Null in a room: a room's scenarios hold both players' hidden cards. */
  exportFile: ((id: string) => void) | null
  /** Why the last save, load, rename, delete or export was refused, in plain words. Cleared by the next one that works. */
  error: string | null
  /** True while a request waits for the room's answer. Always false in practice mode, which answers at once. */
  busy: boolean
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

/** Practice mode's saved scenarios. `state` is the whole game (practice has no hidden cards to leave out). */
export function useLocalScenarios(state: GameState, dispatch: (action: Action) => void): SavedScenarios {
  const [list, setList] = useState(readList)
  const [error, setError] = useState<string | null>(null)

  /** Stores a changed list. Read again first by the caller, so a change made in another tab meanwhile isn't lost. */
  const commit = useCallback((change: SavedListChange, after?: () => void) => {
    if (!change.ok) return setError(change.error)
    if (!write(LIST_KEY, change.list)) return setError(NO_STORAGE)
    after?.()
    setList(change.list)
    setError(null)
  }, [])

  const save = useCallback(
    (name: string) => {
      const current = readList()
      const checked = checkNewSaved(current, name)
      if (!checked.ok) return setError(checked.error)
      const scenario = scenarioFromState(state, checked.name)
      if (!scenario) return setError('This table could not be saved as a scenario.')
      const info: SavedScenarioInfo = { id: newSavedScenarioId(), name: checked.name, savedAt: Date.now() }
      const added = addSaved(current, info)
      if (!added.ok) return setError(added.error)
      // Contents first: a list entry must never point at nothing.
      if (!write(CONTENT_PREFIX + info.id, scenario)) return setError(NO_STORAGE)
      if (!write(LIST_KEY, added.list)) {
        forget(CONTENT_PREFIX + info.id)
        return setError(NO_STORAGE)
      }
      setList(added.list)
      setError(null)
    },
    [state],
  )

  const load = useCallback(
    (id: string) => {
      const current = readList()
      setList(current)
      const info = current.find((saved) => saved.id === id)
      if (!info) return setError(SAVED_GONE)
      const scenario = readContent(id)
      if (!scenario) return setError('This saved scenario can no longer be loaded. Delete it and save it again.')
      // Under its name in the list, which a rename may have changed since it was saved.
      dispatch({ type: 'loadScenario', scenario: { ...scenario, name: info.name } })
      setError(null)
    },
    [dispatch],
  )

  const rename = useCallback((id: string, name: string) => commit(renameSaved(readList(), id, name)), [commit])

  // The list first, then the contents: a failed write leaves an unlisted file, never a listed hole.
  const remove = useCallback((id: string) => commit(removeSaved(readList(), id), () => forget(CONTENT_PREFIX + id)), [commit])

  const loadFile = useCallback(
    (scenario: Scenario) => {
      dispatch({ type: 'loadScenario', scenario })
      setError(null)
    },
    [dispatch],
  )

  const exportFile = useCallback((id: string) => {
    const info = readList().find((saved) => saved.id === id)
    if (!info) return setError(SAVED_GONE)
    const scenario = readContent(id)
    if (!scenario) return setError('This saved scenario can no longer be read. Delete it and save it again.')
    download({ ...scenario, name: info.name })
    setError(null)
  }, [])

  return { list, save, load, rename, remove, loadFile, exportFile, error, busy: false }
}
