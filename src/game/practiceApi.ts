// The Worker calls a practice game makes: the AI helper's model calls, and logging to the Playtest Hub.

import { AiError, type AiModel } from '../../shared/aiHelper.ts'
import type { PracticeArchivePayload, PracticeSyncRequest } from '../../shared/archive.ts'

/** Whether this site has the AI helper set up. Assumed so when the Worker can't be reached: a send then says what went wrong. */
export async function fetchAiAvailable(): Promise<boolean> {
  try {
    const response = await fetch('/api/ai/status', { cache: 'no-store' })
    const body: unknown = await response.json()
    return !(typeof body === 'object' && body !== null && 'available' in body && body.available === false)
  } catch {
    return true
  }
}

export type PasscodeCheck = 'ok' | 'wrongPasscode' | 'notSetUp' | 'failed'

export async function checkAiPasscode(passcode: string): Promise<PasscodeCheck> {
  try {
    const response = await fetch('/api/ai/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode }) })
    if (response.ok) return 'ok'
    if (response.status === 401) return 'wrongPasscode'
    if (response.status === 503) return 'notSetUp'
    return 'failed'
  } catch {
    return 'failed'
  }
}

/** The model for a practice request: each call goes through the Worker, which holds the key. */
export function practiceModel(passcode: string, signal: AbortSignal): AiModel {
  return async (messages, maxTokens) => {
    let response: Response
    try {
      response = await fetch('/api/ai/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode, messages, maxTokens }),
        signal,
      })
    } catch {
      throw new AiError(signal.aborted ? 'The AI took too long to answer. Try again.' : 'Could not reach the AI. Check the connection and try again.')
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new AiError('The AI request failed. Try again.')
    }
    if (!response.ok) {
      const error = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string' ? body.error : null
      throw new AiError(error ?? `The AI request failed (error ${response.status}). Try again.`)
    }
    if (!isModelReply(body)) throw new AiError('The AI request failed. Try again.')
    return body
  }
}

type ModelReply = Awaited<ReturnType<AiModel>>

function isModelReply(value: unknown): value is ModelReply {
  if (typeof value !== 'object' || value === null) return false
  const { content, stop_reason, usage } = value as Record<string, unknown>
  return Array.isArray(content) && content.every((block) => typeof block === 'object' && block !== null && typeof block.type === 'string')
    && (stop_reason === null || typeof stop_reason === 'string')
    && typeof usage === 'object' && usage !== null && typeof (usage as Record<string, unknown>).output_tokens === 'number'
}

export type SyncOutcome = 'saved' | 'deleted' | 'refused' | 'failed'

/**
 * Logs a practice session to the Playtest Hub. `keepalive` lets the request finish after the tab
 * closes; browsers allow that only for small bodies, so a large one is sent the usual way.
 */
export async function syncPracticeSession(key: string, revision: number, session: PracticeArchivePayload, keepalive = false): Promise<SyncOutcome> {
  const body = JSON.stringify({ key, revision, session } satisfies PracticeSyncRequest)
  try {
    const response = await fetch('/api/practice/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: keepalive && new Blob([body]).size <= KEEPALIVE_LIMIT,
      // A stalled upload counts as failed, so it never holds back the next one (or a save) for long.
      signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
    })
    if (response.status === 403 || response.status === 400 || response.status === 413) return 'refused'
    if (!response.ok) return 'failed'
    const result: unknown = await response.json()
    return typeof result === 'object' && result !== null && 'deleted' in result && result.deleted === true ? 'deleted' : 'saved'
  } catch {
    return 'failed'
  }
}

const SYNC_TIMEOUT_MS = 20_000

/** Browsers cap all keepalive bodies in flight at 64 KiB; this leaves room for another. */
const KEEPALIVE_LIMIT = 48 * 1024
