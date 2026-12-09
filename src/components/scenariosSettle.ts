// What the Scenarios sheet is waiting for, and what it does when that ends. Kept out of the
// component, so it can be tested. The sheet never guesses from the list or the table: a request
// ends only with the hook's `result` for it, and a file load with the room's answer to its action.

import type { ScenarioRequestResult } from '../game/scenarioRequests.ts'
import type { ActionOutcome } from '../game/useLocalGame.ts'

export const FILE_NOT_TAKEN = 'This file was not accepted, so the table is as it was.'
export const FILE_UNKNOWN = 'The connection dropped before the room answered, so it is not known whether the file was loaded. Look at the table.'

/**
 * How to find the outcome in the hook's `result`.
 * - `numbered`: a request the hook started and numbered; it ends with the result carrying that number.
 * - `now`: something the hook does in the same tap without a number (a download). It ended by the
 *   next render: a result newer than `after` is a refusal, none is success.
 * - `action`: a file load, sent as an action numbered `id`; it ends with the room's answer to it.
 * - `refused`: a numbered call that returned null. A result newer than `after` is the refusal (a bad
 *   name, no connection); none means the call was ignored, as another request was still waiting.
 * - `earlier`: a request still waiting when the sheet opened, started before it was closed. Its
 *   number isn't known, but while it waits `result` is null, so the next result is its.
 */
export type Waiting =
  | { kind: 'numbered'; id: number }
  | { kind: 'action'; id: number }
  | { kind: 'now' | 'refused' | 'earlier'; after: number | null }

/** What the sheet asked for. Ids are saved scenario ids, so a confirmation acts on the row it named. */
export type Asked =
  | { what: 'save'; name: string }
  | { what: 'load'; id: string }
  | { what: 'rename'; id: string; name: string }
  | { what: 'delete'; id: string }
  | { what: 'download'; id: string; file: string }
  | { what: 'file' }
  | { what: 'earlier' }

export interface Pending {
  asked: Asked
  waiting: Waiting
}

/** Where a message shows: at the top, under the name box, under a row, under the list, or under the file button. */
export type Where = 'top' | 'save' | 'list' | 'file' | { id: string }
export interface Message {
  at: Where
  kind: 'done' | 'error'
  text: string
}

/** What the sheet does when a request ends. */
export interface Settled {
  message: Message | null
  /** Close the sheet, so the table just loaded is in view. */
  close: boolean
  /** Start the name box afresh: the name it held is saved. */
  newName: boolean
  /** Leave the rename box: the new name is in. */
  endRename: boolean
}

type Outcome = Pick<ScenarioRequestResult, 'ok' | 'message'>

const newer = (result: ScenarioRequestResult, after: number | null) => after === null || result.id > after

/**
 * The outcome of what the sheet waits for, or null while it is still out. `action` is what became
 * of a file load's action (GameApi.outcomeOf), for `action` only.
 */
export function outcomeOf(waiting: Waiting, result: ScenarioRequestResult | null, action?: ActionOutcome): Outcome | null {
  if (waiting.kind === 'action') {
    if (action === 'changed') return { ok: true, message: '' }
    if (action === 'unchanged') return { ok: false, message: FILE_NOT_TAKEN }
    if (action === 'unknown') return { ok: false, message: FILE_UNKNOWN }
    return null
  }
  if (waiting.kind === 'numbered') return result?.id === waiting.id ? result : null
  if (waiting.kind === 'earlier') return result && newer(result, waiting.after) ? result : null
  if (result && newer(result, waiting.after)) return result
  // Ignored: a failure with nothing to say, so nothing changes.
  return waiting.kind === 'refused' ? { ok: false, message: '' } : { ok: true, message: '' }
}

/** What to wait for after a numbered call: its own result, or (when it returned null) a refusal or nothing. */
export function waitingFor(id: number | null, result: ScenarioRequestResult | null): Waiting {
  return id === null ? { kind: 'refused', after: result?.id ?? null } : { kind: 'numbered', id }
}

const NOTHING: Settled = { message: null, close: false, newName: false, endRename: false }

/** What the sheet holds when the answer comes, which may be newer typing than what was sent. */
export interface Holding {
  name: string
  renaming: { id: string; name: string } | null
}

/** What to do once `pending` has its outcome. Clears or closes only what still holds the text that was sent. */
export function settle(asked: Asked, outcome: Outcome, holding: Holding): Settled {
  const kind = outcome.ok ? 'done' : 'error'
  const text = outcome.message
  // Keep the player's input on a refusal: the name box, the rename box and the row all stay as they were.
  // A call ignored while another request waited: nothing happened, so nothing changes.
  if (!outcome.ok && !text) return NOTHING
  if (!outcome.ok) {
    const at: Where =
      asked.what === 'save' ? 'save' : asked.what === 'file' ? 'file' : asked.what === 'earlier' ? 'top' : { id: asked.id }
    return { ...NOTHING, message: { at, kind, text } }
  }
  switch (asked.what) {
    case 'save':
      return { ...NOTHING, message: { at: 'save', kind, text }, newName: holding.name === asked.name }
    case 'load':
    case 'file':
      return { ...NOTHING, close: true }
    case 'rename':
      return {
        ...NOTHING,
        endRename: holding.renaming?.id === asked.id && holding.renaming.name === asked.name,
        message: text ? { at: { id: asked.id }, kind, text } : null,
      }
    case 'delete':
      // The row is gone, so the message goes under the list.
      return { ...NOTHING, message: text ? { at: 'list', kind, text } : null }
    case 'download':
      return { ...NOTHING, message: { at: { id: asked.id }, kind, text: `Downloaded as ${asked.file}.` } }
    case 'earlier':
      return { ...NOTHING, message: text ? { at: 'top', kind, text } : null }
  }
}
