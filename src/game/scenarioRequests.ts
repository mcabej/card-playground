// How a saved-scenario request ends: the room's answer, matched by the number the browser sent with
// it, or giving up when no answer comes. Kept out of the hooks, so it can be tested.

import type { ClientMessage } from '../../shared/protocol.ts'
import { checkNewSaved, findConfirmed, isAnswerTo, renameSaved, type SavedScenarioInfo } from '../../shared/savedScenarios.ts'

/** How one request ended. `id` is the number its call returned (a refusal before sending gets one too). */
export interface ScenarioRequestResult {
  id: number
  ok: boolean
  /** What happened, in plain words: what was done, or why not. */
  message: string
}

export interface ScenarioRequests {
  /** The number the next request gets. */
  next: number
  /** The request waiting for the room's answer. One at a time: a call meanwhile sends nothing and changes nothing. */
  waiting: number | null
  /** How the latest request ended. Null while one waits (nothing sets it meanwhile), and before any. */
  result: ScenarioRequestResult | null
}

export const NO_REQUESTS: ScenarioRequests = { next: 1, waiting: null, result: null }

/** How long a request waits for the room before the browser gives up on it. */
export const REQUEST_TIMEOUT_MS = 10_000

export const NO_ANSWER = 'The room did not answer. Check the list to see whether it worked.'
export const NOT_CONNECTED = 'Not connected to the game. Try again in a moment.'

/** Starts a request: it waits for an answer, and the last result is cleared. */
export function begin(requests: ScenarioRequests): { requests: ScenarioRequests; id: number } {
  const id = requests.next
  return { id, requests: { next: id + 1, waiting: id, result: null } }
}

/** A request refused before it was sent (a bad name, no connection), when none is waiting. */
export function refuse(requests: ScenarioRequests, message: string): ScenarioRequests {
  return { ...requests, next: requests.next + 1, result: { id: requests.next, ok: false, message } }
}

/** A request answered at once (practice mode). */
export function settle(requests: ScenarioRequests, ok: boolean, message: string): { requests: ScenarioRequests; id: number } {
  const id = requests.next
  return { id, requests: { next: id + 1, waiting: null, result: { id, ok, message } } }
}

/** The room's answer. Only one to the waiting request counts: a late answer to an older one is ignored. */
export function answer(requests: ScenarioRequests, message: { request?: number; ok: boolean; message: string }): ScenarioRequests {
  if (!isAnswerTo(requests.waiting, message)) return requests
  return { ...requests, waiting: null, result: { id: requests.waiting!, ok: message.ok, message: message.message } }
}

/** Gives up on request `id` (its time ran out, or the socket dropped). Nothing, if it is not the one waiting. */
export function giveUp(requests: ScenarioRequests, id: number | null): ScenarioRequests {
  if (id === null || requests.waiting !== id) return requests
  return { ...requests, waiting: null, result: { id, ok: false, message: NO_ANSWER } }
}

/** Forgets the last result, for something that is not a numbered request (loading a file). */
export function clearResult(requests: ScenarioRequests): ScenarioRequests {
  return requests.result === null ? requests : { ...requests, result: null }
}

export function busyOf(requests: ScenarioRequests): boolean {
  return requests.waiting !== null
}

/** The latest request's refusal, else null. */
export function errorOf(requests: ScenarioRequests): string | null {
  return requests.result && !requests.result.ok ? requests.result.message : null
}

/** What a player asked of the room's saved scenarios. */
export type ScenarioCall =
  | { type: 'save'; name: string }
  | { type: 'load'; id: string; name?: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'remove'; id: string; name?: string }

/**
 * What a call does: the message to send (numbered `id`) and the requests' state once it is sent. No
 * message and no id when it is refused before sending: while a request waits (nothing changes, its
 * result stays null), or for a bad name (the reason is in `result`). Names go out cleaned, so a name
 * that passes here always fits a message the room reads.
 */
export function startRequest(
  requests: ScenarioRequests,
  list: SavedScenarioInfo[],
  call: ScenarioCall,
): { requests: ScenarioRequests; id: number | null; message: ClientMessage | null } {
  if (busyOf(requests)) return { requests, id: null, message: null }
  const refused = (error: string) => ({ requests: refuse(requests, error), id: null, message: null })
  let build: (request: number) => ClientMessage
  if (call.type === 'save') {
    const checked = checkNewSaved(list, call.name)
    if (!checked.ok) return refused(checked.error)
    build = (request) => ({ type: 'saveScenario', name: checked.name, request })
  } else if (call.type === 'rename') {
    const change = renameSaved(list, call.id, call.name)
    if (!change.ok) return refused(change.error)
    const name = change.list.find((saved) => saved.id === call.id)!.name
    build = (request) => ({ type: 'renameSavedScenario', id: call.id, name, request })
  } else {
    const type = call.type === 'load' ? 'loadSavedScenario' : 'deleteSavedScenario'
    const name = call.name
    if (name !== undefined) {
      // Refused here when this browser already knows of a rename; the room checks again, as it may know sooner.
      const found = findConfirmed(list, call.id, name, call.type === 'load' ? 'Load' : 'Delete')
      if (!found.ok) return refused(found.error)
    }
    build = (request) => ({ type, id: call.id, ...(name !== undefined ? { name } : {}), request })
  }
  const started = begin(requests)
  return { requests: started.requests, id: started.id, message: build(started.id) }
}
