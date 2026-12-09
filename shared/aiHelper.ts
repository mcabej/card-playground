// The AI helper's tool loop: ask the model, turn each tool call into an action, apply it to a private
// working copy of the game, tell the model how it went, and repeat until the model is done. Only then
// do the changes reach the table, all at once. The model call and the room are passed in, so this
// runs the same against a fake model in tests.

import type Anthropic from '@anthropic-ai/sdk'
import { applyAction, MAX_CHARACTERS, withLogLine, type ActionContext, type GameState, type Seat } from './game.ts'
import { aiGameSummary, replayInput, replayToolCall, toolCallToAction } from './aiTools.ts'
import { aiEntryText, type AiEntry } from './protocol.ts'

/** Most tool calls one request may make, rejected ones included: one edit per character of a full game, and room to fix some. */
export const MAX_AI_TOOL_CALLS = MAX_CHARACTERS + 20
/**
 * Most model calls one request may make, so a confused model can't loop (and spend) forever. The
 * model can make many tool calls in one turn, so a few rounds reach MAX_AI_TOOL_CALLS.
 */
export const MAX_AI_ROUNDS = 10
/**
 * Most the model may write in one request, thinking included, over all its calls together: each call
 * may write only what is left. A full set of MAX_CHARACTERS with every field at its limit is about
 * 45,000 tokens of tool input in one answer, so this leaves room for its thinking and the short
 * answer after it. A set as players write one is far smaller. It also caps what one request costs.
 */
export const AI_OUTPUT_BUDGET = 64_000
/**
 * Longest a whole request may take, every model call together, however each one is going: long
 * enough to write AI_OUTPUT_BUDGET at about 70 tokens a second.
 */
export const AI_REQUEST_TIMEOUT_MS = 15 * 60_000
/** Longest reply kept in the chat. */
export const MAX_AI_REPLY = 2000
/** Most chat entries a room keeps. */
export const MAX_TRANSCRIPT = 50
/** How many earlier chat entries the model sees, so "now make it 4" makes sense to it. */
export const AI_CONTEXT_ENTRIES = 10

/** The chat with one more entry, keeping the newest MAX_TRANSCRIPT. */
export function addEntry(transcript: AiEntry[], entry: Omit<AiEntry, 'id' | 'at'>, now = Date.now()): AiEntry[] {
  const id = (transcript.at(-1)?.id ?? 0) + 1
  return [...transcript, { id, at: now, ...entry }].slice(-MAX_TRANSCRIPT)
}

type MessageParam = Anthropic.Beta.BetaMessageParam
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam

/**
 * One call to the model with the conversation so far, writing at most `maxTokens`. The caller adds
 * the system prompt and tools.
 */
export type AiModel = (
  messages: MessageParam[],
  maxTokens: number,
) => Promise<Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason'> & { usage: Pick<Anthropic.Beta.BetaUsage, 'output_tokens'> }>

/** A failure whose message is safe and useful to show the players. */
export class AiError extends Error {}

export interface AiRoom {
  /** The game as it is right now. The other player may have moved since the request started. */
  current: () => GameState
  /**
   * Stores a game made from `current()` with no wait in between, as one undo step for the player
   * who asked, together with the reply to the request, so the chat never shows changes without
   * their answer. False when saving failed and nothing changed.
   */
  commit: (next: GameState, reply: AiReply) => boolean
}

export interface AiRequest {
  model: AiModel
  room: AiRoom
  /** Observes log changes on the replay that is offered to the room's commit. */
  onLog?: ActionContext['onLog']
  seat: Seat
  text: string
  /** The chat before this request. */
  transcript: AiEntry[]
  random: () => number
  now: () => number
}

/** A reply as the chat stores it: the model's own words, and apart from them the room's note on changes not made. */
export interface AiReply {
  text: string
  notMade?: string
  notMadeCounts?: AiEntry['notMadeCounts']
}

export interface AiOutcome extends AiReply {
  /** The reply as the players see it (aiEntryText). */
  reply: string
  /** How many changes reached the table. */
  changes: number
  /** How many staged changes no longer applied when they were stored. The reply names them. */
  skipped: number
  error: boolean
}

/** A tool call the working copy accepted, kept to make again on the live game. */
interface Staged {
  name: string
  /** Only what it changed, so making it again doesn't write back values the model merely repeated. */
  input: unknown
  /** The random numbers it used, so a new character gets the same id the model was told. */
  draws: number[]
  /** What it did, in the game's own words. */
  line: string
  /** Starting turns on a game staged by this request requires that game to be created on replay. */
  startsTurnsAfterReset: boolean
}

const STAGED_NOTE =
  'This is the game with your changes so far. They reach the table together when you finish your reply; ' +
  'if the request stops early, none of them do.'

export async function runAiRequest(request: AiRequest): Promise<AiOutcome> {
  const { model, room, seat, text } = request
  const start = room.current()
  const messages: MessageParam[] = [
    ...earlierTurns(request.transcript, start),
    // The player's name is quoted as data; only the request itself is theirs to word.
    { role: 'user', content: `${aiGameSummary(start, seat)}\n\n${JSON.stringify(start.players[seat].name)} asks: ${text}` },
  ]
  // The private working copy: the model sees its own changes, and the table sees none until the end.
  let working = start
  let gameWithTurns = start.turnMarker ? start.gameNumber : null
  const staged: Staged[] = []
  let calls = 0
  let written = 0
  try {
    for (let round = 0; round < MAX_AI_ROUNDS; round++) {
      const left = AI_OUTPUT_BUDGET - written
      if (left <= 0) return incomplete('The request needed more writing than one request may do. Try asking for fewer changes at once.')
      const response = await model(messages, left)
      written += response.usage.output_tokens
      switch (response.stop_reason) {
        case 'end_turn':
        case 'stop_sequence':
          return commit(request, staged, replyText(response.content) || 'Done.')
        case 'tool_use':
          break
        case 'pause_turn':
          // The API paused a long turn: sending it back as it is lets the model carry on. A paused
          // turn with our own tool calls in it has no results to send, so it can't carry on.
          if (response.content.some((block) => block.type === 'tool_use')) return incomplete('The AI stopped before it finished.')
          messages.push({ role: 'assistant', content: response.content })
          continue
        // A tool call cut off at max_tokens may be missing fields, so nothing from it runs.
        case 'max_tokens':
          return incomplete('The answer got too long. Try asking for fewer changes at once.')
        case 'model_context_window_exceeded':
          return incomplete('The request got too long for the AI. Try a smaller one.')
        case 'refusal':
          return incomplete('The AI declined that request.')
        case 'compaction':
        case null:
          return incomplete('The AI stopped before it finished.')
        default: {
          // A stop reason added by a newer SDK fails to compile here, so it gets handled on purpose.
          const unknown: never = response.stop_reason
          return incomplete(`The AI stopped for a reason this game does not know (${String(unknown)}).`)
        }
      }

      const uses = response.content.filter((block) => block.type === 'tool_use')
      if (uses.length === 0) return incomplete('The AI stopped before it finished.')
      calls += uses.length
      if (calls > MAX_AI_TOOL_CALLS) {
        return incomplete(`One request can make at most ${MAX_AI_TOOL_CALLS} changes. Try a smaller request.`)
      }
      messages.push({ role: 'assistant', content: response.content })

      const results: ToolResult[] = []
      for (const use of uses) {
        // The call's own reason first, as it says the most; then any rule for the whole request.
        const checked = toolCallToAction(use.name, use.input, working)
        const restarting = 'action' in checked && checked.action.type === 'startTurns' && gameWithTurns === working.gameNumber
        const made = restarting ? { error: 'the turn marker was already on for this game during the request. Only the players can restart it' } : checked
        if ('error' in made) {
          results.push(toolResult(use.id, `Not applied: ${made.error}.`, true))
          continue
        }
        const draws: number[] = []
        const random = () => {
          const n = request.random()
          draws.push(n)
          return n
        }
        const after = applyAction(working, made.action, { seat, random, now: request.now() })
        if (after === working) {
          const why = 'it changes nothing, or the table does not allow it (for example, too many of something, or a name already taken)'
          results.push(toolResult(use.id, `Not applied: ${why}.`, true))
          continue
        }
        const line = newLogLines(working, after)
        // The log line names what players named, so it is quoted as data too.
        results.push(toolResult(use.id, `Applied: ${JSON.stringify(line)}`, false))
        staged.push({
          name: use.name,
          input: replayInput(use.name, use.input, made.action, working),
          draws,
          line,
          startsTurnsAfterReset: made.action.type === 'startTurns' && working.gameNumber !== start.gameNumber,
        })
        if (after.turnMarker) gameWithTurns = after.gameNumber
        working = after
      }
      messages.push({ role: 'user', content: [...results, { type: 'text', text: `${aiGameSummary(working, seat)}\n\n${STAGED_NOTE}` }] })
    }
    return incomplete(`The request took more than ${MAX_AI_ROUNDS} steps.`)
  } catch (error) {
    return incomplete(error instanceof AiError ? error.message : 'The AI request failed. Try again.')
  }
}

/**
 * Makes the staged changes again, in order, on the live game as it is now, and stores them in one
 * go. Nothing here waits, so no other move can slip in. A change that no longer applies (the
 * other player deleted its character meanwhile, say) is left out and named in the reply.
 */
function commit(request: AiRequest, staged: Staged[], reply: string): AiOutcome {
  const { room, seat, text } = request
  const live = room.current()
  const now = request.now()
  let next = live
  const skipped: string[] = []
  for (const change of staged) {
    // Even an identical new game may have been started by the other player while the AI worked.
    if (change.startsTurnsAfterReset && next.gameNumber === live.gameNumber) {
      skipped.push(change.line)
      continue
    }
    // The same random numbers as on the working copy, then fresh ones if this change needs more.
    let i = 0
    const random = () => (i < change.draws.length ? change.draws[i++] : request.random())
    const ctx: ActionContext = { seat, random, now, onLog: request.onLog }
    const made = replayToolCall(change.name, change.input, next)
    // The first change says in the game log that the AI made it for this player.
    const before = next === live ? withLogLine(next, ctx, `asked the AI: "${shorten(text, 80)}"`) : next
    const after = 'error' in made ? before : applyAction(before, made.action, ctx)
    if (after === before) skipped.push(change.line)
    else next = after
  }
  const changes = staged.length - skipped.length
  const stored = withSkipped(reply, changes, skipped)
  if (changes > 0 && !room.commit(next, stored)) return incomplete('Saving the changes failed. Try again.')
  return { ...stored, reply: aiEntryText({ ...stored, ...(changes > 0 ? { changed: true } : {}) }), changes, skipped: skipped.length, error: false }
}

/**
 * The reply, and when some changes were left out, a note with the counts first and then as many of
 * those changes as fit, saying how many more there are. Together (aiEntryText) they fit the chat.
 * When none were made, the chat shows only the note, since the model's reply says what it changed.
 */
function withSkipped(reply: string, changes: number, skipped: string[]): AiReply {
  if (skipped.length === 0) return { text: shorten(reply, MAX_AI_REPLY) }
  // A long reply must not push the changes not made out of the chat, so it gets half the room.
  const text = shorten(reply, MAX_AI_REPLY / 2)
  const notMadeCounts = { notMade: skipped.length, of: changes + skipped.length }
  const room = changes === 0 ? MAX_AI_REPLY : MAX_AI_REPLY - text.length - 2
  const made = changes === 0 ? 'Made no changes' : `Made ${changes} ${changes === 1 ? 'change' : 'changes'}`
  const counts = `${made}. ${skipped.length} could not be made because the table changed while the AI was working`
  const again = ` Ask again if you still want ${skipped.length === 1 ? 'it' : 'them'}.`
  for (let listed = skipped.length; listed > 0; listed--) {
    const more = skipped.length - listed
    const note = `${counts}: ${skipped.slice(0, listed).join('; ')}${more > 0 ? `; and ${more} more not listed` : ''}.${again}`
    if (note.length <= room) return { text, notMade: note, notMadeCounts }
  }
  return { text, notMade: shorten(`${counts}.${again}`, room), notMadeCounts }
}

/** A request that did not finish. Its staged changes are dropped, so the table is as it was. */
function incomplete(reason: string): AiOutcome {
  const reply = shorten(`${reason} Nothing was changed.`, MAX_AI_REPLY)
  return { reply, text: reply, changes: 0, skipped: 0, error: true }
}

/**
 * The last few finished exchanges as conversation turns. A question whose reply failed is left out
 * with it: the API would join it to the next question, and a refused one would be asked again. The
 * name and the earlier question are quoted: they are done, so they are context, never instructions.
 */
function earlierTurns(transcript: AiEntry[], game: GameState): MessageParam[] {
  const turns: MessageParam[] = []
  transcript.forEach((entry, i) => {
    const reply = transcript[i + 1]
    if (entry.from !== 'player' || reply?.from !== 'ai' || reply.error) return
    const asked = `${JSON.stringify(game.players[entry.seat].name)} asked: ${JSON.stringify(entry.text)}`
    // Only the model's own words: the room's note (notMade) names what players named, unquoted. When
    // some changes were not made, a note of the room's own with counts only, so the model does not
    // build on changes that never happened.
    const note = roomNote(reply)
    turns.push({ role: 'user', content: asked }, { role: 'assistant', content: note ? `${reply.text}\n\n${note}` : reply.text })
  })
  return turns.slice(-AI_CONTEXT_ENTRIES)
}

/** What the model is told about an earlier reply's changes not made: fixed wording and numbers, nothing players wrote. */
function roomNote(reply: AiEntry): string | undefined {
  if (!reply.notMade) return undefined
  const counts = reply.notMadeCounts
  // A reply stored before the counts were says only that some were not made.
  const which = !counts
    ? 'some of the changes in this reply were not made'
    : counts.notMade >= counts.of
      ? counts.of === 1
        ? 'the change in this reply was not made'
        : `none of the ${counts.of} changes in this reply were made`
      : `${counts.notMade} of the ${counts.of} changes in this reply ${counts.notMade === 1 ? 'was' : 'were'} not made`
  return `Room note: ${which}, because the table changed while the helper was working.`
}

function toolResult(id: string, content: string, isError: boolean): ToolResult {
  return { type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }
}

/**
 * The log lines an action added, which say what it did in the game's own words. The model's results
 * and the chat are seen by both players, so each line is the other player's wording, which names no
 * secret card.
 */
export function newLogLines(before: GameState, after: GameState): string {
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
