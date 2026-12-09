import type { GameState } from '../../shared/game.ts'
import { SCENARIO_NAME_MAX } from '../../shared/savedScenarios.ts'

/** The name a save suggests for the table: the turn, if one is being tracked, and the time. */
export function suggestTableName(state: GameState, now = new Date()): string {
  const date = now.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  return (state.turnMarker ? `Turn ${state.turnMarker.number} · ${date}` : date).slice(0, SCENARIO_NAME_MAX)
}
