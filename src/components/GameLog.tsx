import { useContext, useEffect, useRef, useState, type FormEvent } from 'react'
import { cleanNote, logToText, NOTE_MAX, otherSeat, type GameState, type Seat } from '../../shared/game.ts'
import type { NoteProblem } from '../game/noteDraft.ts'
import { LogDispatchContext, type LogNotes } from './logDispatch.ts'

interface Props {
  state: GameState
  seat: Seat
}

// The counter shows once a note gets this close to the limit, so it doesn't distract before then.
const COUNTER_FROM = 30

/** Everything that happened, newest first, with a box to write notes into it. */
export function GameLog({ state, seat }: Props) {
  const notes = useContext(LogDispatchContext)
  const me = state.players[seat].name
  const them = state.players[otherSeat(seat)].name
  const [copied, setCopied] = useState(false)
  // The log text to copy by hand, when this browser won't let the page copy it.
  const [manualCopy, setManualCopy] = useState<string | null>(null)

  const copy = async () => {
    const text = logToText(state, seat)
    if (await copyText(text)) {
      setCopied(true)
      setManualCopy(null)
    } else setManualCopy(text)
  }

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <section className="log">
      <div className="log-head">
        <h3 className="zone-label">Game log</h3>
        <div className="log-tools">
          <button type="button" className="btn btn-ghost" aria-label="Copy log" onClick={copy}>
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button type="button" className="btn btn-ghost" aria-label="Download log" onClick={() => download(logToText(state, seat))}>
            Download
          </button>
        </div>
      </div>
      <span className="log-copied" role="status">
        {copied ? 'Log copied' : ''}
      </span>
      {manualCopy !== null && <ManualCopy text={manualCopy} onClose={() => setManualCopy(null)} />}
      {notes && <NoteBox notes={notes} />}
      <ol>
        {state.log
          .slice()
          .reverse()
          .map((entry) => (
            <li key={entry.id} className={entry.note ? 'is-note' : undefined}>
              <strong>{entry.seat === seat ? me : them}</strong> {entry.note && <span className="log-note-tag">Note</span>}
              {entry.note && ' '}
              {entry.text}
            </li>
          ))}
      </ol>
    </section>
  )
}

/** What the box says about a note it still holds after sending. */
const PROBLEMS: Record<NoteProblem, string> = {
  notSent: 'Not sent: the connection is down. Your note is kept here; tap Send when it is back.',
  refused: 'The table did not take this note. It is kept here.',
  unknown: 'The connection dropped before the note was confirmed, so it may or may not be saved. Look in the log before sending it again.',
}

// The draft lives in the board (`notes`), not here: this box unmounts when the screen switches.
function NoteBox({ notes }: { notes: LogNotes }) {
  const { note } = notes
  const draft = note.text
  const form = useRef<HTMLFormElement>(null)

  const send = (event: FormEvent) => {
    event.preventDefault()
    notes.send()
  }

  // On an iPad the on-screen keyboard can cover the box: scroll it back into sight once the keyboard is up.
  const keepInSight = () => {
    const viewport = window.visualViewport
    const reveal = () => {
      const box = form.current?.getBoundingClientRect()
      if (!box) return
      const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight
      if (box.bottom > bottom || box.top < 0) form.current?.scrollIntoView({ block: 'center' })
    }
    viewport?.addEventListener('resize', reveal, { once: true })
    // In case the keyboard was already up (switching from another field), or there is no visualViewport.
    setTimeout(reveal, 350)
  }

  const left = NOTE_MAX - draft.length
  const waiting = note.sending !== null
  return (
    <form ref={form} className="note-form" onSubmit={send}>
      <div className="note-row">
        <input
          className="input note-input"
          type="text"
          enterKeyHint="send"
          autoComplete="off"
          maxLength={NOTE_MAX}
          placeholder="Write a note"
          aria-label="Write a note"
          value={draft}
          onChange={(event) => notes.type(event.target.value)}
          // A paste of the same words, or a composition not yet in the text, is still the player at work.
          onPaste={notes.touch}
          onCompositionStart={notes.touch}
          onBeforeInput={notes.touch}
          onFocus={keepInSight}
        />
        <button type="submit" className="btn btn-primary" disabled={!cleanNote(draft) || waiting}>
          {waiting ? 'Sending' : 'Send'}
        </button>
      </div>
      {left <= COUNTER_FROM && (
        <span className={`note-count${left === 0 ? ' is-full' : ''}`} aria-live="polite">
          {left === 0 ? `${NOTE_MAX} characters, the most a note can have` : `${left} left`}
        </span>
      )}
      {note.problem && (
        <p className="note-slow" role="status">
          {PROBLEMS[note.problem]}
        </p>
      )}
    </form>
  )
}

/** The log in a box to select and copy by hand, for a browser that won't let the page copy it. */
function ManualCopy({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div className="log-manual-copy">
      <p>This browser won't let the page copy. Select the text below and copy it.</p>
      <textarea
        className="input"
        readOnly
        rows={4}
        value={text}
        aria-label="Game log text"
        // Selected once on opening, so a log update doesn't undo a selection the player made.
        autoFocus
        onFocus={(event) => event.target.select()}
      />
      <button type="button" className="btn" onClick={onClose}>
        Done
      </button>
    </div>
  )
}

/** Copies with the clipboard API, or the old way where that is not allowed (plain http, some iPads). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const box = document.createElement('textarea')
    box.value = text
    box.setAttribute('readonly', '')
    box.style.position = 'fixed'
    box.style.opacity = '0'
    document.body.append(box)
    box.select()
    box.setSelectionRange(0, text.length)
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    box.remove()
    return ok
  }
}

/** Saves the log as a .txt file named with today's date and time, so two downloads don't clash. */
function download(text: string) {
  const now = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`
  const url = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `card-playground-log-${stamp}.txt`
  document.body.append(link)
  link.click()
  link.remove()
  // Give the browser a moment to start the download before the file's address goes away.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
