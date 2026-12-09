import { parseScenario, type Scenario } from '../../shared/scenario.ts'

const KEY = 'playground.pendingScenario'
let pending: string | null = null

export function stagePracticeScenario(scenario: Scenario): void {
  const text = JSON.stringify(scenario)
  pending = text
  try {
    window.sessionStorage.setItem(KEY, text)
  } catch {
    // Navigation still works with this tab's in-memory copy.
  }
}

export function consumePracticeScenario(): Scenario | null {
  let text = pending
  pending = null
  try {
    // The in-memory copy, when present, is from this page's most recent launch.
    text ??= window.sessionStorage.getItem(KEY)
    window.sessionStorage.removeItem(KEY)
  } catch {
    // Some browsers block access to sessionStorage.
  }
  if (text === null) return null
  try {
    const value: unknown = JSON.parse(text)
    return parseScenario(value)
  } catch {
    return null
  }
}
