// What a practice game needs from the Worker. Practice runs in the browser, so these are plain HTTP
// calls: the AI helper's model calls (the tool loop itself runs in the browser, on the practice game),
// and logging the session to the Playtest Hub as it is played.

import { AI_CONTEXT_ENTRIES, AI_OUTPUT_BUDGET, AiError, MAX_AI_ROUNDS, type AiModel } from '../shared/aiHelper.ts'
import { isPracticeKey, MAX_PRACTICE_ARCHIVE_LENGTH, parsePracticeArchivePayload, PRACTICE_ARCHIVE_TOO_LARGE } from '../shared/archive.ts'
import { MAX_AI_PASSCODE } from '../shared/protocol.ts'
import { AI_REQUEST_TIMEOUT_MS, aiConfigured, claudeModel, passcodeMatches } from './ai.ts'
import { json, readBody } from './admin.ts'
import { archiveFor } from './archive.ts'

/** Largest model call a practice game may send: its whole conversation so far, a new card set included. */
const MAX_AI_MESSAGE_LENGTH = 4 * 1024 * 1024
/** Most messages one call can hold: the earlier exchanges, the question, and two per round. */
const MAX_AI_MESSAGES = 2 * AI_CONTEXT_ENTRIES + 1 + 2 * MAX_AI_ROUNDS

export async function handlePractice(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname
  const method = request.method
  if (method === 'GET' && path === '/api/ai/status') return json({ available: aiConfigured(env) })
  if (method === 'POST' && (path === '/api/ai/check' || path === '/api/ai/message')) return handleAi(request, env, path === '/api/ai/check')
  if (method === 'POST' && path === '/api/practice/sync') return handleSync(request, env)
  return json({ error: 'Not found.' }, 404)
}

async function readJson(request: Request, maxLength: number): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const body = await readBody(request, maxLength)
  if (body === null) return { ok: false, response: json({ error: 'The request is too large.' }, 413) }
  try {
    return { ok: true, value: JSON.parse(body) }
  } catch {
    return { ok: false, response: json({ error: 'The request must be valid JSON.' }, 400) }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The passcode check, or one model call for the AI helper in practice. Same passcode, model, system
 * prompt and tools as a room's; only the conversation comes from the browser.
 */
async function handleAi(request: Request, env: Env, checkOnly: boolean): Promise<Response> {
  if (!aiConfigured(env)) return json({ error: 'The AI helper is not set up for this game.' }, 503)
  const body = await readJson(request, checkOnly ? 4096 : MAX_AI_MESSAGE_LENGTH)
  if (!body.ok) return body.response
  const { value } = body
  if (!isRecord(value) || typeof value.passcode !== 'string' || value.passcode.length > MAX_AI_PASSCODE) {
    return json({ error: 'Invalid request.' }, 400)
  }
  if (!await passcodeMatches(value.passcode, env.AI_PASSCODE)) return json({ error: 'Wrong passcode.' }, 401)
  if (checkOnly) return json({ ok: true })

  const { messages, maxTokens } = value
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_AI_MESSAGES
    || !messages.every((message) => isRecord(message) && (message.role === 'user' || message.role === 'assistant'))) {
    return json({ error: 'Invalid conversation.' }, 400)
  }
  if (typeof maxTokens !== 'number' || !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > AI_OUTPUT_BUDGET) {
    return json({ error: 'Invalid token limit.' }, 400)
  }
  try {
    const model = claudeModel(env, AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS))
    const { content, stop_reason, usage } = await model(messages as Parameters<AiModel>[0], maxTokens)
    return json({ content, stop_reason, usage: { output_tokens: usage.output_tokens } })
  } catch (error) {
    // claudeModel says what went wrong in words the player can read, and logs the detail.
    return json({ error: error instanceof AiError ? error.message : 'The AI request failed. Try again.' }, 502)
  }
}

/**
 * Logs a practice game to the Playtest Hub. No admin passcode, as a room logs itself without one;
 * instead the tab's own random key claims the session, so nobody else can write to it.
 */
async function handleSync(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request, MAX_PRACTICE_ARCHIVE_LENGTH)
  if (!body.ok) return body.response.status === 413 ? json({ error: PRACTICE_ARCHIVE_TOO_LARGE }, 413) : body.response
  const { value } = body
  if (!isRecord(value) || !isPracticeKey(value.key)) return json({ error: 'Invalid practice key.' }, 400)
  const { revision } = value
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return json({ error: 'Invalid revision.' }, 400)
  const parsed = parsePracticeArchivePayload(value.session)
  if (!parsed.ok) return json({ error: parsed.error }, 400)
  try {
    const result = await archiveFor(env).syncPracticeSession(parsed.payload, await sha256(value.key), revision, Date.now())
    if (!result.ok) return json({ error: 'This practice session belongs to another tab.' }, 403)
    return json(result)
  } catch (error) {
    console.error('Logging a practice session failed', error)
    return json({ error: 'The playtest archive is temporarily unavailable.' }, 503)
  }
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
