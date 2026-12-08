// The AI helper chat as the room stores it. Kept apart from the room, so it can be tested without the Workers runtime.

import { MAX_TRANSCRIPT } from '../shared/aiHelper.ts'
import type { AiEntry } from '../shared/protocol.ts'

/** The chat with one more entry, keeping the newest MAX_TRANSCRIPT. */
export function addEntry(transcript: AiEntry[], entry: Omit<AiEntry, 'id' | 'at'>, now = Date.now()): AiEntry[] {
  const id = (transcript.at(-1)?.id ?? 0) + 1
  return [...transcript, { id, at: now, ...entry }].slice(-MAX_TRANSCRIPT)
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
