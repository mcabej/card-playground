// What the room keeps per socket about that connection's numbered actions. Apart from the room so
// it can be tested without the Workers runtime.

import type { Seat } from '../shared/game.ts'
import type { ActionAck } from '../shared/protocol.ts'

/**
 * Whether the room should deal with an action numbered `seq`, given the last answer on that socket.
 * Numbers only go up on one connection, so a repeat or an older one is a replay and is refused. A
 * socket stored before numbers existed has no answer yet.
 */
export function takesSeq(last: ActionAck | null | undefined, seq: number | undefined): boolean {
  return seq === undefined || !last || seq > last.seq
}

/** Who made an undo step: the seat, and the tab and number of the action when a tab sent one numbered. */
export interface UndoStepBy {
  by: Seat
  tab?: string
  seq?: number
}

/**
 * Whether an undo from `seat`'s tab `tab` takes back the latest undo step `last`. A bare undo takes
 * the seat's latest move, whoever on the seat made it (another tab, the AI helper, a scenario load).
 * One naming action `of` takes it only if that tab made it with that number: otherwise something came
 * after it, and taking that back instead would surprise the player. A step stored without a tab (an
 * older browser, older history, the helper, a saved scenario) can only be taken by a bare undo.
 */
export function undoTakes(last: UndoStepBy | undefined, seat: Seat, tab: string | undefined, of: number | undefined): boolean {
  if (!last || last.by !== seat) return false
  if (of === undefined) return true
  return tab !== undefined && last.tab === tab && last.seq === of
}

/** The answer after dealing with an action. An unnumbered one leaves it as it was. */
export function ackAfter(last: ActionAck | null | undefined, seq: number | undefined, changed: boolean): ActionAck | null {
  return seq === undefined ? (last ?? null) : { seq, changed }
}
