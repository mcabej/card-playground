// The AI helper chat as the room stores it. Kept apart from the room, so it can be tested without the Workers runtime.

import { MAX_TRANSCRIPT } from '../shared/aiHelper.ts'
import type { AiEntry } from '../shared/protocol.ts'

/** The chat with one more entry, keeping the newest MAX_TRANSCRIPT. */
export function addEntry(transcript: AiEntry[], entry: Omit<AiEntry, 'id' | 'at'>, now = Date.now()): AiEntry[] {
  const id = (transcript.at(-1)?.id ?? 0) + 1
  return [...transcript, { id, at: now, ...entry }].slice(-MAX_TRANSCRIPT)
}

/** What the chat says in place of an answer the room could not store. */
export const SAVE_FAILED_REPLY = 'Saving the answer went wrong, so nothing was changed. Try again.'

/**
 * The chat with a request's reply, stored by `save`. When storing fails, a failed reply takes its
 * place in memory instead, so the question is never left unanswered: a resend then gets saveFailed,
 * and a tab that reconnects sees the request ended. It is stored with the next chat the room stores.
 */
export function withReply(
  transcript: AiEntry[],
  reply: Omit<AiEntry, 'id' | 'at'>,
  save: (chat: AiEntry[]) => boolean,
  now = Date.now(),
): { saved: boolean; transcript: AiEntry[] } {
  const chat = addEntry(transcript, reply, now)
  if (save(chat)) return { saved: true, transcript: chat }
  const { seat, requestId } = reply
  const failed = addEntry(transcript, { seat, from: 'ai', text: SAVE_FAILED_REPLY, error: true, saveFailed: true, ...(requestId ? { requestId } : {}) }, now)
  return { saved: false, transcript: failed }
}

/**
 * A stored chat as the room loads it. A question with no answer means the room restarted while the
 * AI was working on it: it gets a failed reply with the same request id, so the asker's browser can
 * tell its request ended. A chat stored before requests had ids still loads, without one.
 */
export function loadTranscript(stored: AiEntry[] | undefined, now = Date.now()): AiEntry[] {
  const transcript = stored ?? []
  const last = transcript.at(-1)
  if (last?.from !== 'player') return transcript
  return addEntry(
    transcript,
    {
      seat: last.seat,
      from: 'ai',
      text: 'The AI helper was interrupted, so nothing was changed. Ask again.',
      error: true,
      ...(last.requestId ? { requestId: last.requestId } : {}),
    },
    now,
  )
}
