// What the room keeps per socket about that connection's numbered actions. Apart from the room so
// it can be tested without the Workers runtime.

import type { ActionAck } from '../shared/protocol.ts'

/**
 * Whether the room should deal with an action numbered `seq`, given the last answer on that socket.
 * Numbers only go up on one connection, so a repeat or an older one is a replay and is refused. A
 * socket stored before numbers existed has no answer yet.
 */
export function takesSeq(last: ActionAck | null | undefined, seq: number | undefined): boolean {
  return seq === undefined || !last || seq > last.seq
}

/** The answer after dealing with an action. An unnumbered one leaves it as it was. */
export function ackAfter(last: ActionAck | null | undefined, seq: number | undefined, changed: boolean): ActionAck | null {
  return seq === undefined ? (last ?? null) : { seq, changed }
}
