// Calling Claude for the AI helper, and checking the helper's passcode. The tool loop itself is in
// shared/aiHelper.ts, so it can be tested without the API.

import Anthropic from '@anthropic-ai/sdk'
import { AiError, type AiModel } from '../shared/aiHelper.ts'
import { AI_TOOL_DEFINITIONS } from '../shared/aiTools.ts'

/**
 * Longest one model call may wait for the API to start answering; the SDK then retries it once.
 * The SDK stops this timer once the response headers arrive, so a stream that stalls after that is
 * only ended by AI_REQUEST_TIMEOUT_MS.
 */
const AI_CALL_TIMEOUT_MS = 60_000
/**
 * Most the model may write in one answer, thinking included. A full set of MAX_CHARACTERS with every
 * field at its limit is about 45,000 tokens of tool input, and it comes in one answer (the model may
 * send several tool calls at once), so this leaves room for its thinking. A set as players write
 * one is far smaller. The model allows up to 128,000; an answer this long needs streaming.
 */
const AI_MAX_TOKENS = 64_000
/**
 * Longest a whole request may take, every model call together, however each one is going: long
 * enough to write AI_MAX_TOKENS at about 70 tokens a second.
 */
export const AI_REQUEST_TIMEOUT_MS = 15 * 60_000

const SYSTEM_PROMPT = `You help two players prototype a 2-player card game on a shared online card table. They ask you in plain words to change how the game is set up, and you make the changes with your tools. Both players see every change at once.

What you can do: change the game's settings (which clears the table), edit, add and remove characters, and replace all the characters with a new set (which also clears the table). You cannot see where cards are, move cards, play the game or change HP and energy during play, so if a request needs that, say so and suggest doing it by hand.

How to work:
- Each request comes with the current game: settings, players and every character with its id. Use those ids. After each batch of changes you get the game again with your changes so far. They reach the table together when you finish your reply, and none of them do if the request stops early.
- Make the whole change the player asked for. For a request about a group (for example "every Mage"), change each matching character. When a request is unclear, make a sensible choice rather than asking, and mention it.
- Invent names, traits and abilities that fit the game when asked for new characters. Keep ability text short and concrete, like a real card. Stay within the limits given in the tool descriptions.
- If a tool call is not applied, the result says why. Fix it and try again if you can; otherwise tell the player.
- Do not clear the table (new game or a new set) unless the request needs it.
- When done, reply in one to three short sentences saying what you changed. No lists, no markdown.`

/** Whether this Worker has what the AI helper needs. Without it, the room says the helper is not set up. */
export function aiConfigured(env: Env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY && env.AI_PASSCODE && env.AI_MODEL)
}

/** The model call for one request. `signal` ends every call when the whole request has taken too long. */
export function claudeModel(env: Env, signal: AbortSignal): AiModel {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: AI_CALL_TIMEOUT_MS, maxRetries: 1 })
  return async (messages) => {
    try {
      // Streamed, so a long answer (a whole new card set) is not cut off by an HTTP timeout. The
      // stream is only collected: the changes still wait for the finished answer and its stop reason.
      const stream = client.beta.messages.stream(
        {
          model: env.AI_MODEL,
          max_tokens: AI_MAX_TOKENS,
          output_config: { effort: 'medium' },
          // If the model declines for policy reasons, the API retries on its default fallback model.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          // The system prompt and tools are the same every call, and a request makes several calls.
          cache_control: { type: 'ephemeral' },
          system: SYSTEM_PROMPT,
          tools: AI_TOOL_DEFINITIONS,
          messages,
        },
        { signal },
      )
      return await stream.finalMessage()
    } catch (error) {
      throw explain(error)
    }
  }
}

/** A message for the players, and a log line for the owner. Neither includes the key. */
function explain(error: unknown): AiError {
  const status = error instanceof Anthropic.APIError ? error.status : undefined
  console.error('AI request failed', error instanceof Error ? error.name : 'unknown error', status ?? '')
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new AiError('The AI rejected this game’s API key. The owner needs to check the ANTHROPIC_API_KEY secret.')
  }
  if (error instanceof Anthropic.NotFoundError) return new AiError('The AI model is not found. The owner needs to check AI_MODEL.')
  if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.OverloadedError) {
    return new AiError('The AI is busy right now. Try again in a minute.')
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError || error instanceof Anthropic.APIUserAbortError) {
    return new AiError('The AI took too long to answer. Try again.')
  }
  if (error instanceof Anthropic.APIConnectionError) return new AiError('Could not reach the AI. Try again.')
  if (error instanceof Anthropic.APIError) return new AiError(`The AI request failed (error ${status}). Try again.`)
  return new AiError('The AI request failed. Try again.')
}

/** Compares in constant time. Hashing first gives both sides the same length, so that leaks nothing either. */
export async function passcodeMatches(given: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder()
  const [a, b] = await Promise.all([given, expected].map((text) => crypto.subtle.digest('SHA-256', encoder.encode(text))))
  return crypto.subtle.timingSafeEqual(a, b)
}
