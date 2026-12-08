import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { GameState, Seat } from '../../shared/game.ts'
import { MAX_AI_PASSCODE, MAX_AI_TEXT } from '../../shared/protocol.ts'
import { forgetPasscode, readPasscode, savePasscode } from '../game/aiPasscode.ts'
import type { AiChat } from '../game/useLocalGame.ts'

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
  text: string
  /** The newest log and chat entries when it was sent, to spot what it added. */
  logId: number
  chatId: number
  /** The room took it: it is in the chat, so the box can be cleared. */
  accepted: boolean
  /** A passcode typed for this request. Remembered once the room takes the request, so a wrong one never is. */
  newPasscode: string | null
}

type Notice = { kind: 'error' | 'info'; text: string }

const EXAMPLES = [
  'Make it 3 on the board with 4 slots per row',
  'Give every Mage 2 less HP',
  'Add a healer with 5 HP and one cheap heal',
  'Replace the cards with 8 pirate-themed characters',
]

// The room's own words for a wrong passcode; every other refusal is shown as it comes.
const WRONG_PASSCODE = 'Wrong passcode.'
// The game log line the room adds when a request changed something.
const ASKED_LINE = 'asked the AI'
/** A request the room never answers (a dropped connection) stops blocking the box after this. */
const NO_ANSWER_MS = 15_000
const COUNT_FROM = MAX_AI_TEXT - 100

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
  // The newest log entry of this player's last request that changed the table, while Undo would take it back.
  const [undoMark, setUndoMark] = useState<number | null>(null)
  // A keyboard with a mouse sends on Enter. A touch keyboard's Enter adds a line, and Send sends.
  const [sendsOnEnter] = useState(() => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches ?? false)
  const [seenResult, setSeenResult] = useState(ai?.lastResult ?? null)
  const panel = useRef<HTMLElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const passcodeInput = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const passcodeId = useId()

  const transcript = ai?.transcript ?? []
  const thinking = ai?.thinking ?? null
  const nameOf = (who: Seat) => (who === seat ? 'You' : state.players[who].name)
  const lastLogId = state.log.at(-1)?.id ?? 0
  const myLastLogId = state.log.findLast((entry) => entry.seat === seat)?.id ?? 0

  // The room took a request, so its passcode was right: remember it and stop asking.
  function rememberPasscode(code: string) {
    setSavedPasscode(code)
    setAskingPasscode(false)
    setPasscode('')
  }

  // The room took the request: it is in the chat now, so the box is free for the next one.
  const tookIt =
    pending !== null &&
    (pending.accepted ||
      thinking === seat ||
      transcript.some((entry) => entry.id > pending.chatId && entry.from === 'player' && entry.seat === seat))
  const result = ai?.lastResult ?? null
  if (result !== seenResult) {
    // The answer to this browser's request.
    setSeenResult(result)
    if (result && pending) {
      setPending(null)
      if (tookIt && pending.newPasscode) rememberPasscode(pending.newPasscode)
      if (result.ok) {
        setNotice(null)
        setDraft('')
        // Only a request that changed the table adds lines to the log, starting with "asked the AI".
        const added = state.log.filter((entry) => entry.seat === seat && entry.id > pending.logId)
        if (added.some((entry) => entry.text.startsWith(ASKED_LINE))) setUndoMark(added.at(-1)!.id)
      } else {
        // Refused or failed: the request goes back in the box to try again.
        setDraft((draft) => draft || pending.text)
        if (result.message === WRONG_PASSCODE) {
          setSavedPasscode(null)
          setPasscode('')
          setAskingPasscode(true)
          setNotice({ kind: 'error', text: 'Wrong passcode, so this browser forgot it. Enter it again to send.' })
        } else {
          // A failure after the room took it is already in the chat as an error.
          setNotice(tookIt ? null : { kind: 'error', text: result.message })
        }
      }
    }
  } else if (pending && tookIt && !pending.accepted) {
    setPending({ ...pending, accepted: true })
    setDraft('')
    if (pending.newPasscode) rememberPasscode(pending.newPasscode)
  }

  useEffect(() => {
    if (savedPasscode === null) forgetPasscode()
    else savePasscode(savedPasscode)
  }, [savedPasscode])

  // No answer at all (the connection dropped): give the box back rather than wait forever.
  useEffect(() => {
    if (!pending || thinking === seat) return
    const timer = window.setTimeout(() => {
      setPending(null)
      setDraft((draft) => draft || pending.text)
      if (!pending.accepted) setNotice({ kind: 'error', text: 'The room did not answer. Check the connection and try again.' })
    }, NO_ANSWER_MS)
    return () => window.clearTimeout(timer)
  }, [pending, thinking, seat])

  // Newest at the bottom, kept in view as entries arrive.
  const lastEntryId = transcript.at(-1)?.id
  const showUndoHint = undoMark !== null && canUndo && myLastLogId === undoMark
  useEffect(() => {
    if (open && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [open, lastEntryId, thinking, showUndoHint])
  // Also when the chat gets shorter, e.g. the passcode box opens or the iPad turns.
  const inRoom = ai !== null
  useEffect(() => {
    const element = list.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [inRoom])

  // Focus moves into the panel when it opens, but not into the box: on an iPad that pops up the keyboard.
  useEffect(() => {
    if (open) panel.current?.focus()
  }, [open])

  useEffect(() => {
    if (askingPasscode) passcodeInput.current?.focus()
  }, [askingPasscode])

  const usable = ai !== null && ai.available
  const busy = pending !== null || thinking !== null
  const text = draft.trim()
  const canSend = usable && !busy && text.length > 0 && (!askingPasscode || passcode.length > 0)

  const send = () => {
    if (!ai || !canSend) return
    const code = askingPasscode ? passcode : savedPasscode
    if (!code) {
      // Asked for on the first send only, then remembered.
      setNotice(null)
      setAskingPasscode(true)
      return
    }
    setNotice(null)
    setUndoMark(null)
    setPending({ text, logId: lastLogId, chatId: transcript.at(-1)?.id ?? 0, accepted: false, newPasscode: askingPasscode ? code : null })
    ai.ask(text, code)
  }

  const onInputKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    // Cmd/Ctrl+Enter sends from any keyboard, including one attached to an iPad.
    if (event.metaKey || event.ctrlKey || (sendsOnEnter && !event.shiftKey)) {
      event.preventDefault()
      send()
    }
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
  if (pending && !pending.accepted) status = 'Sending…'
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
          <ol ref={list} className="ai-transcript" aria-label="Chat with the AI helper" aria-live="polite">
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
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      send()
                    }}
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
