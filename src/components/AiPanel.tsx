import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { GameState, Seat } from '../../shared/game.ts'
import { MAX_AI_PASSCODE, MAX_AI_TEXT, newAiRequestId, type AiEntry, type AiReason } from '../../shared/protocol.ts'
import { forgetPasscode, readPasscode, savePasscode } from '../game/aiPasscode.ts'
import type { AiChat, AiResult } from '../game/useLocalGame.ts'

interface Props {
  /** Null in a practice game: there is no room to run the helper. */
  ai: AiChat | null
  state: GameState
  seat: Seat
  canUndo: boolean
  /** Kept mounted while closed, so a typed request and a running one survive closing the panel. */
  open: boolean
  onClose: () => void
}

/** This browser's request on its way: refused, or taken by the room and answered. */
interface Pending {
  /** Made here and sent with it: the room puts it on the request's question, reply and result. */
  id: string
  text: string
  sentAt: number
  /** The room took it: its question is in the chat, so the box can be cleared. */
  accepted: boolean
  /** A passcode typed for this request. Remembered once the room takes the request, so a wrong one never is. */
  newPasscode: string | null
}

/** How a request ended: from its result, or from its reply in the chat when the result was lost (a reconnect). */
interface Outcome {
  ok: boolean
  reason: AiReason
  message: string
  changed: boolean
  /** Its reply is in the chat, so the chat already says what went wrong. */
  inChat: boolean
}

type Notice = { kind: 'error' | 'info'; text: string }

const EXAMPLES = [
  'Make it 3 on the board with 4 slots per row',
  'Give every Mage 2 less HP',
  'Add a healer with 5 HP and one cheap heal',
  'Replace the cards with 8 pirate-themed characters',
]

/** A request the room has not taken after this long (while connected) was lost on the way. */
const NO_ANSWER_MS = 15_000
/** The room stopped working on a taken request but its reply never came: given up on after this. */
const NO_REPLY_MS = 15_000
/** Past this, a request is taking long enough to say so. A stalled model call ends after 2 minutes. */
const SLOW_MS = 60_000
/** The room ends a request after 15 minutes (AI_REQUEST_TIMEOUT_MS); a minute more, and the answer was lost. */
const GIVE_UP_MS = 16 * 60_000
const COUNT_FROM = MAX_AI_TEXT - 100
/** How close to the bottom (in px) still counts as reading the newest entry. */
const NEAR_BOTTOM = 48

/** This seat's entry for the request, by id. The seat too, since the other player could copy an id they saw. */
const isEntryOf = (pending: Pending, seat: Seat, from: AiEntry['from']) => (entry: AiEntry) =>
  entry.from === from && entry.seat === seat && entry.requestId === pending.id

function outcomeOf(pending: Pending, seat: Seat, transcript: AiEntry[], result: AiResult | null): Outcome | null {
  const reply = transcript.find(isEntryOf(pending, seat, 'ai'))
  if (result?.id === pending.id) {
    return { ok: result.ok, reason: result.reason, message: result.message, changed: result.changes > 0, inChat: reply !== undefined }
  }
  if (!reply) return null
  return { ok: !reply.error, reason: reply.error ? 'failed' : 'ok', message: reply.text, changed: reply.changed === true, inChat: true }
}

/**
 * The AI helper chat, beside the table rather than over it, so players watch the table change as
 * they ask. Shared by both players; the passcode is asked for once and remembered in this browser.
 */
export function AiPanel({ ai, state, seat, canUndo, open, onClose }: Props) {
  const [draft, setDraft] = useState('')
  const [passcode, setPasscode] = useState('')
  const [askingPasscode, setAskingPasscode] = useState(false)
  // The remembered passcode. Storage follows it (see below).
  const [savedPasscode, setSavedPasscode] = useState(readPasscode)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  // The id of a pending request that has taken long enough to say so.
  const [slowId, setSlowId] = useState<string | null>(null)
  // The newest log entry of this player's last request that changed the table, while Undo would take it back.
  const [undoMark, setUndoMark] = useState<number | null>(null)
  // A keyboard with a mouse sends on Enter. A touch keyboard's Enter adds a line, and Send sends.
  const [sendsOnEnter] = useState(() => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? false)
  const panel = useRef<HTMLElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const passcodeInput = useRef<HTMLInputElement>(null)
  // Whether the last element to take focus was in the panel, for when focus has since dropped to the page.
  const focusWasHere = useRef(false)
  // Whether the reader is at the newest entry. Only then do new entries scroll into view.
  const following = useRef(true)
  const inputId = useId()
  const passcodeId = useId()

  const transcript = ai?.transcript ?? []
  const thinking = ai?.thinking ?? null
  const connected = ai?.connected ?? false
  const nameOf = (who: Seat) => (who === seat ? 'You' : state.players[who].name)
  const myLastLogId = state.log.findLast((entry) => entry.seat === seat)?.id ?? 0

  // The room took a request, so its passcode was right: remember it and stop asking.
  function rememberPasscode(code: string) {
    setSavedPasscode(code)
    setAskingPasscode(false)
    setPasscode('')
  }

  // Only this request's own question, result or reply counts: never another tab's, or an older request's.
  const tookIt = pending !== null && (pending.accepted || transcript.some(isEntryOf(pending, seat, 'player')))
  const outcome = pending ? outcomeOf(pending, seat, transcript, ai?.lastResult ?? null) : null
  if (pending && outcome) {
    setPending(null)
    if (pending.newPasscode && (tookIt || outcome.ok)) rememberPasscode(pending.newPasscode)
    if (outcome.ok) {
      setNotice(null)
      // Once taken, the box was cleared and anything in it now was typed since: it stays.
      if (!pending.accepted) setDraft('')
      if (outcome.changed) setUndoMark(myLastLogId)
    } else {
      // Refused or failed: the request goes back in the box to try again, unless something new is there.
      setDraft((draft) => draft || pending.text)
      if (outcome.reason === 'wrongPasscode') {
        setSavedPasscode(null)
        setPasscode('')
        setAskingPasscode(true)
        setNotice({ kind: 'error', text: 'Wrong passcode, so this browser forgot it. Enter it again to send.' })
      } else {
        // A failure whose reply is in the chat is explained there already.
        setNotice(outcome.inChat ? null : { kind: 'error', text: outcome.message })
      }
    }
  } else if (pending && tookIt && !pending.accepted) {
    setPending({ ...pending, accepted: true })
    // Read-only until now, so it holds only the request's own text.
    setDraft('')
    if (pending.newPasscode) rememberPasscode(pending.newPasscode)
  }

  // Gives up on the pending request: its text goes back in the box, and the notice says why.
  const giveUp = useCallback((lost: Pending, why: string) => {
    setPending(null)
    setDraft((draft) => draft || lost.text)
    setNotice({ kind: 'error', text: why })
  }, [])

  useEffect(() => {
    if (savedPasscode === null) forgetPasscode()
    else savePasscode(savedPasscode)
  }, [savedPasscode])

  // Never taken: lost on the way. Counted only while connected; a reconnect then brings the chat that shows whether the room took it.
  useEffect(() => {
    if (!pending || pending.accepted || !connected) return
    const timer = window.setTimeout(() => giveUp(pending, 'The room did not answer. Check the connection and try again.'), NO_ANSWER_MS)
    return () => window.clearTimeout(timer)
  }, [pending, connected, giveUp])

  // Taken, and the room is no longer working for this seat, but no reply came: its answer was lost.
  const replyLost = pending !== null && pending.accepted && connected && thinking !== seat
  useEffect(() => {
    if (!replyLost || !pending) return
    const timer = window.setTimeout(
      () => giveUp(pending, 'The request ended, but its answer did not reach this browser. Check the chat and the table before asking again.'),
      NO_REPLY_MS,
    )
    return () => window.clearTimeout(timer)
  }, [replyLost, pending, giveUp])

  // However the room and the connection behave, a request is given up on once the room's own limit has passed.
  useEffect(() => {
    if (!pending) return
    const slow = window.setTimeout(() => setSlowId(pending.id), Math.max(0, pending.sentAt + SLOW_MS - Date.now()))
    const end = window.setTimeout(
      () => giveUp(pending, 'No answer came in time. Check the chat and the table before asking again.'),
      Math.max(0, pending.sentAt + GIVE_UP_MS - Date.now()),
    )
    return () => {
      window.clearTimeout(slow)
      window.clearTimeout(end)
    }
  }, [pending, giveUp])

  // Newest at the bottom, followed as entries arrive while the reader is there; someone reading older ones is left alone.
  const lastEntryId = transcript.at(-1)?.id
  const showUndoHint = undoMark !== null && canUndo && myLastLogId === undoMark
  const toBottom = () => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }
  const onListScroll = () => {
    const element = list.current
    if (element) following.current = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_BOTTOM
  }
  useEffect(() => {
    // Opening shows the newest.
    if (!open) return
    following.current = true
    toBottom()
  }, [open])
  useEffect(() => {
    if (open && following.current) toBottom()
  }, [open, lastEntryId, thinking, showUndoHint])
  // Also when the chat gets shorter, e.g. the passcode box opens or the iPad turns.
  const inRoom = ai !== null
  useEffect(() => {
    const element = list.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      if (following.current) toBottom()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [inRoom])

  // Focus moves into the panel when it opens, but not into the box: on an iPad that pops up the keyboard.
  useEffect(() => {
    if (open) panel.current?.focus()
  }, [open])

  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      focusWasHere.current = panel.current?.contains(event.target as Node) ?? false
    }
    document.addEventListener('focusin', onFocus)
    return () => document.removeEventListener('focusin', onFocus)
  }, [])

  // Into the passcode box only while the panel has the focus: not from under a card or the rules
  // opened over it. A tapped button (or a disabled one) may leave focus on the page, so that counts
  // if the panel had it last.
  useEffect(() => {
    if (!askingPasscode || !open || document.querySelector('[role="dialog"]')) return
    const active = document.activeElement
    const onPage = active === null || active === document.body
    if (panel.current?.contains(active) || (onPage && focusWasHere.current)) passcodeInput.current?.focus()
  }, [askingPasscode, open])

  const usable = ai !== null && ai.available
  const busy = pending !== null || thinking !== null
  const text = draft.trim()
  const canSend = usable && connected && !busy && text.length > 0 && (!askingPasscode || passcode.length > 0)

  const send = () => {
    if (!ai || !canSend) return
    const code = askingPasscode ? passcode : savedPasscode
    if (!code) {
      // Asked for on the first send only, then remembered.
      setNotice(null)
      setAskingPasscode(true)
      return
    }
    const id = newAiRequestId()
    if (!ai.ask(id, text, code)) {
      setNotice({ kind: 'error', text: 'Not connected, so it was not sent. Send again once the connection is back.' })
      return
    }
    setNotice(null)
    setUndoMark(null)
    following.current = true
    setPending({ id, text, sentAt: Date.now(), accepted: false, newPasscode: askingPasscode ? code : null })
  }

  const onInputKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    // Cmd/Ctrl+Enter sends from any keyboard, including one attached to an iPad.
    if (event.metaKey || event.ctrlKey || (sendsOnEnter && !event.shiftKey)) {
      event.preventDefault()
      // Holding Enter down sends once.
      if (!event.repeat) send()
    }
  }

  const onPasscodeKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter while composing (an IME) picks the composed text; it doesn't send.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    if (!event.repeat) send()
  }

  const forget = () => {
    setSavedPasscode(null)
    setNotice({ kind: 'info', text: 'Passcode forgotten. You will be asked for it next time you send.' })
  }

  const fillExample = (example: string) => {
    setDraft(example)
    input.current?.focus()
  }

  let status: string | null = null
  if (!connected) status = pending ? 'Connection lost. Waiting for it to come back to hear about your request…' : 'Not connected. You can send once the connection is back.'
  else if (pending && !pending.accepted) status = 'Sending…'
  else if (pending && slowId === pending.id) status = 'Still working. A big change can take a few minutes; it stops by itself after 15.'
  else if (thinking === seat) status = 'You can ask again once the AI has answered.'
  else if (thinking) status = `The AI is working on ${state.players[thinking].name}'s request. You can send once it is done.`
  else if (askingPasscode) status = 'Enter the passcode, then press Send.'
  else if (sendsOnEnter) status = 'Enter sends. Shift+Enter starts a new line.'

  return (
    <aside
      ref={panel}
      className="ai-panel"
      aria-label="AI helper"
      tabIndex={-1}
      hidden={!open}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <header className="ai-header">
        <h2 className="ai-title">AI helper</h2>
        <div className="sheet-header-buttons">
          {/* Up here, out of the way of the chat, which needs the room on an upright iPad. */}
          {ai?.available && savedPasscode !== null && !askingPasscode && (
            <button type="button" className="btn btn-ghost ai-forget" onClick={forget}>
              Forget passcode
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </header>

      {!ai ? (
        <div className="ai-body">
          <p className="sheet-note">
            The AI helper needs a game room, so both players see the chat and its changes. To use it, go back to the start page
            and create a room.
          </p>
        </div>
      ) : (
        <>
          <ol ref={list} className="ai-transcript" aria-label="Chat with the AI helper" aria-live="polite" onScroll={onListScroll}>
            {!ai.available && (
              <li className="sheet-note">The AI helper isn't set up yet: the owner of this site needs to add the API key and the passcode.</li>
            )}
            {ai.available && transcript.length === 0 && (
              <li className="ai-intro">
                <p>Ask for a change to the game in plain words. Both players see the chat, and the change reaches the table for both.</p>
                <div className="ai-examples">
                  {EXAMPLES.map((example) => (
                    <button key={example} type="button" className="btn ai-example" disabled={busy} onClick={() => fillExample(example)}>
                      {example}
                    </button>
                  ))}
                </div>
              </li>
            )}
            {transcript.map((entry) => (
              <li
                key={entry.id}
                className={`ai-entry is-${entry.from}${entry.error ? ' is-error' : ''}${entry.from === 'player' && entry.seat === seat ? ' is-mine' : ''}`}
              >
                <div className="ai-entry-who">
                  {entry.from === 'player' ? nameOf(entry.seat) : entry.error ? 'AI helper · did not work' : 'AI helper'}
                </div>
                <p className="ai-entry-text">{entry.text}</p>
              </li>
            ))}
            {showUndoHint && <li className="ai-undo-hint">Undo takes back everything from your last request.</li>}
            {thinking && (
              <li className="ai-entry is-ai is-thinking">
                <span className="ai-dots" aria-hidden="true" />
                {thinking === seat ? 'Working on your request…' : `Working on ${state.players[thinking].name}'s request…`}
              </li>
            )}
          </ol>

          {ai.available && (
            <div className="ai-compose">
              {notice && (
                <p className={`sheet-note ai-notice is-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
                  {notice.text}
                </p>
              )}
              <label className="visually-hidden" htmlFor={inputId}>
                Your request to the AI helper
              </label>
              <textarea
                ref={input}
                id={inputId}
                className="input ai-input"
                rows={3}
                maxLength={MAX_AI_TEXT}
                value={draft}
                readOnly={pending !== null && !pending.accepted}
                placeholder="Ask for a change…"
                enterKeyHint={sendsOnEnter ? 'send' : 'enter'}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onInputKey}
              />
              {askingPasscode && (
                <div className="ai-passcode">
                  <label className="field-label" htmlFor={passcodeId}>
                    Passcode
                  </label>
                  {/* No form and no user name, so Safari has no login to offer to save. */}
                  <input
                    ref={passcodeInput}
                    id={passcodeId}
                    className="input"
                    type="password"
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={MAX_AI_PASSCODE}
                    readOnly={pending !== null}
                    value={passcode}
                    onChange={(event) => setPasscode(event.target.value)}
                    onKeyDown={onPasscodeKey}
                  />
                  <p className="draft-help">Ask the owner of this site for it. This browser remembers it, so you only enter it once.</p>
                </div>
              )}
              <div className="ai-compose-row">
                <span className="draft-help ai-status" role="status">
                  {status}
                </span>
                {draft.length > COUNT_FROM && (
                  <span className={`ai-count${draft.length >= MAX_AI_TEXT ? ' is-full' : ''}`}>
                    {draft.length} / {MAX_AI_TEXT}
                  </span>
                )}
                <button type="button" className="btn btn-primary ai-send" disabled={!canSend} onClick={send}>
                  Send
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </aside>
  )
}
