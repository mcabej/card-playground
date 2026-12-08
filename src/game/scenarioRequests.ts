// How a saved-scenario request ends: the room's answer, matched by the number the browser sent with
// it, or giving up when no answer comes. Kept out of the hooks, so it can be tested.

import { isAnswerTo } from '../../shared/savedScenarios.ts'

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
  /** The request waiting for the room's answer. One at a time: a second one is refused meanwhile. */
  waiting: number | null
  /** How the latest request ended. Null while it waits, and before any. */
  result: ScenarioRequestResult | null
}

export const NO_REQUESTS: ScenarioRequests = { next: 1, waiting: null, result: null }

/** How long a request waits for the room before the browser gives up on it. */
export const REQUEST_TIMEOUT_MS = 10_000

export const NO_ANSWER = 'The room did not answer. Check the list to see whether it worked.'
export const WAIT_FOR_LAST = 'Wait for the last change to the saved scenarios to finish.'
export const NOT_CONNECTED = 'Not connected to the game. Try again in a moment.'

/** Starts a request: it waits for an answer, and the last result is cleared. */
export function begin(requests: ScenarioRequests): { requests: ScenarioRequests; id: number } {
  const id = requests.next
  return { id, requests: { next: id + 1, waiting: id, result: null } }
}

/** A request refused before it was sent. It doesn't touch one that is still waiting. */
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
