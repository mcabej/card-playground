import { createContext } from 'react'
import type { Action } from '../../shared/game.ts'

/**
 * How the game log sends a note. A context rather than a prop, so the screens that show the log need
 * not pass it down: the board provides it once. Without it the log is read-only.
 */
export const LogDispatchContext = createContext<((action: Action) => void) | null>(null)
