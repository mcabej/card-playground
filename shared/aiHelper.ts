// The AI helper's tool loop: ask the model, turn each tool call into an action, apply it as the
// player who asked, tell the model how it went, and repeat until the model is done. The model call
// and the room are passed in, so this runs the same against a fake model in tests.

import type Anthropic from '@anthropic-ai/sdk'
import { applyAction, withLogLine, type ActionContext, type GameState, type Seat } from './game.ts'
import { aiGameSummary, toolCallToAction } from './aiTools.ts'
import type { AiEntry } from './protocol.ts'

/** Most model calls one request may make, so a confused model can't loop (and spend) forever. */
export const MAX_AI_ROUNDS = 6
/** Most changes one request may make. Enough to edit every character of a big set one by one. */
export const MAX_AI_TOOL_CALLS = 40
/** Longest reply kept in the chat. */
export const MAX_AI_REPLY = 2000
/** Most chat entries a room keeps. */
export const MAX_TRANSCRIPT = 50
/** How many earlier chat entries the model sees, so "now make it 4" makes sense to it. */
export const AI_CONTEXT_ENTRIES = 10

type MessageParam = Anthropic.Beta.BetaMessageParam
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam

/** One call to the model with the conversation so far. The caller adds the system prompt and tools. */
export type AiModel = (messages: MessageParam[]) => Promise<Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason'>>

/** A failure whose message is safe and useful to show the players. */
export class AiError extends Error {}

export interface AiRoom {
  /** The game as it is right now. The other player may have moved since the last call. */
  current: () => GameState
  /** Stores a game made from `current()` by this request. False when saving failed and nothing changed. */
  commit: (next: GameState) => boolean
}

export interface AiRequest {
  model: AiModel
  room: AiRoom
  seat: Seat
  text: string
  /** The chat before this request. */
  transcript: AiEntry[]
  random: () => number
  now: () => number
}

export interface AiOutcome {
  reply: string
  /** How many changes were applied (and stored). */
  changes: number
  error: boolean
}

export async function runAiRequest(request: AiRequest): Promise<AiOutcome> {
  const { model, room, seat, text } = request
  const game = room.current()
  const messages: MessageParam[] = [
    ...earlierTurns(request.transcript, game),
    { role: 'user', content: `${aiGameSummary(game, seat)}\n\n${game.players[seat].name} asks: ${text}` },
  ]
  let changes = 0
  let calls = 0
  try {
    for (let round = 0; round < MAX_AI_ROUNDS; round++) {
      const response = await model(messages)
      if (response.stop_reason === 'refusal') return outcome('The AI declined that request.', changes, true)
      const uses = response.content.filter((block) => block.type === 'tool_use')
      // A tool call cut off at max_tokens may be missing fields, so none of that turn's calls run.
      if (response.stop_reason === 'max_tokens') {
        return outcome('The answer got too long. Try asking for fewer changes at once.', changes, true)
      }
      if (uses.length === 0) return outcome(replyText(response.content) || 'Done.', changes, false)
      messages.push({ role: 'assistant', content: response.content })

      // Every call of this turn is applied to the game as it is now, with no wait in between, and
      // stored in one go: no other player's move can slip in and be overwritten.
      const base = room.current()
      let next = base
      let applied = 0
      const results: ToolResult[] = []
      for (const use of uses) {
        if (calls >= MAX_AI_TOOL_CALLS) {
          results.push(toolResult(use.id, `Not applied: one request can make at most ${MAX_AI_TOOL_CALLS} changes.`, true))
          continue
        }
        calls++
        const made = toolCallToAction(use.name, use.input, next)
        if ('error' in made) {
          results.push(toolResult(use.id, `Not applied: ${made.error}.`, true))
          continue
        }
        const ctx: ActionContext = { seat, random: request.random, now: request.now() }
        // The first change of the request says in the game log that the AI made it for this player.
        const before = changes + applied === 0 ? withLogLine(next, ctx, `asked the AI: "${shorten(text, 80)}"`) : next
        const after = applyAction(before, made.action, ctx)
        if (after === before) {
          results.push(toolResult(use.id, 'Not applied: it changes nothing, or the table does not allow it (for example, too many characters).', true))
          continue
        }
        results.push(toolResult(use.id, `Applied: ${newLogLines(before, after)}`, false))
        next = after
        applied++
      }
      if (next !== base) {
        if (!room.commit(next)) return outcome('Saving the changes failed. Try again.', changes, true)
        changes += applied
      }
      if (calls >= MAX_AI_TOOL_CALLS) {
        return outcome(`Made ${changes} changes and stopped: one request can make at most ${MAX_AI_TOOL_CALLS}.`, changes, false)
      }
      // The table as it is now goes after the results, since the other player may have changed it.
      messages.push({ role: 'user', content: [...results, { type: 'text', text: aiGameSummary(room.current(), seat) }] })
    }
    return outcome(`Made ${changes} changes and stopped: the request took too many steps.`, changes, false)
  } catch (error) {
    const message = error instanceof AiError ? error.message : 'The AI request failed. Try again.'
    return outcome(changes > 0 ? `${message} (${changes} changes were made before that.)` : message, changes, true)
  }
}

function outcome(reply: string, changes: number, error: boolean): AiOutcome {
  return { reply: shorten(reply, MAX_AI_REPLY), changes, error }
}

/** The last few chat entries as conversation turns. Failed replies are left out: they only confuse it. */
function earlierTurns(transcript: AiEntry[], game: GameState): MessageParam[] {
  const turns: MessageParam[] = transcript
    .filter((entry) => !entry.error)
    .slice(-AI_CONTEXT_ENTRIES)
    .map((entry) =>
      entry.from === 'player'
        ? { role: 'user', content: `${game.players[entry.seat].name} asked: ${entry.text}` }
        : { role: 'assistant', content: entry.text },
    )
  // The conversation must start with the user.
  while (turns[0]?.role === 'assistant') turns.shift()
  return turns
}

function toolResult(id: string, content: string, isError: boolean): ToolResult {
  return { type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }
}

/** The log lines an action added, which say what it did in the game's own words. */
function newLogLines(before: GameState, after: GameState): string {
  const lastId = before.log.at(-1)?.id ?? 0
  const lines = after.log.filter((entry) => entry.id > lastId).map((entry) => entry.publicText ?? entry.text)
  return lines.join('; ') || 'done'
}

function replyText(content: Anthropic.Beta.BetaContentBlock[]): string {
  return content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim()
}

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
