import { useState, type FormEvent } from 'react'
import { isRoomId, newRoomId } from '../../shared/protocol.ts'
import { saveName, savedName } from '../game/identity.ts'
import { navigate } from '../game/router.ts'

/** Reads a room code from what was typed: a bare code, or a pasted room link (`…/r/<code>`). */
function roomCodeFrom(input: string): string {
  const clean = input.trim().toLowerCase()
  const fromLink = clean.match(/\/r\/([a-z0-9]+)\/?(?:[?#].*)?$/)
  return fromLink ? fromLink[1] : clean
}

export function HomePage() {
  const [name, setName] = useState(savedName)
  const [code, setCode] = useState('')
  const cleanName = name.trim()
  const cleanCode = roomCodeFrom(code)
  const codeIsValid = isRoomId(cleanCode)

  const create = (event: FormEvent) => {
    event.preventDefault()
    if (!cleanName) return
    saveName(cleanName)
    navigate(`/r/${newRoomId()}`)
  }

  const join = (event: FormEvent) => {
    event.preventDefault()
    if (!cleanName || !codeIsValid) return
    saveName(cleanName)
    navigate(`/r/${cleanCode}`)
  }

  return (
    <main className="home home-start">
      <div className="home-stack">
        <div className="home-card">
          <header className="home-header">
            <CardsMark />
            <div>
              <h1 className="home-title">Card Playground</h1>
              <p className="home-lead">Make a room, send the link to the other player, and play on the same table.</p>
            </div>
          </header>

          {/* The name is used for both creating and joining, so it sits above both. */}
          <div className="home-field">
            <label className="field-label" htmlFor="name">
              Your name
            </label>
            <input
              id="name"
              className="input"
              value={name}
              maxLength={20}
              autoComplete="nickname"
              placeholder="e.g. Josh"
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          <form onSubmit={create}>
            <button type="submit" className="btn btn-primary btn-block" disabled={!cleanName}>
              Create game room
            </button>
          </form>

          <div className="home-divider" role="separator">
            <span>or join a friend</span>
          </div>

          <form onSubmit={join} className="home-join">
            <input
              className="input"
              value={code}
              placeholder="Room code or link"
              aria-label="Room code or link"
              aria-invalid={code.trim() !== '' && !codeIsValid}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => setCode(event.target.value)}
            />
            <button type="submit" className="btn" disabled={!cleanName || !codeIsValid}>
              Join
            </button>
          </form>
          {code.trim() !== '' && !codeIsValid && (
            <p className="home-hint">Room codes are 4–12 letters and numbers.</p>
          )}
          {codeIsValid && !cleanName && <p className="home-hint">Add your name above to join.</p>}

          {/* No name needed: both seats are yours, and nothing leaves this tab. */}
          <button type="button" className="home-option" onClick={() => navigate('/local')}>
            <span className="home-option-text">
              <span className="home-option-title">Practice alone</span>
              <span className="home-option-note">Play both sides in this tab. Nothing is shared or saved online.</span>
            </span>
            <Chevron />
          </button>
        </div>

        <button type="button" className="home-footer-link" onClick={() => navigate('/admin')}>
          Playtest Hub
          <Chevron />
        </button>
      </div>
    </main>
  )
}

function CardsMark() {
  return (
    <svg className="home-mark" viewBox="0 0 40 40" aria-hidden="true">
      <rect x="5" y="10" width="17" height="24" rx="3" transform="rotate(-14 13.5 22)" />
      <rect x="18" y="6" width="17" height="24" rx="3" transform="rotate(12 26.5 18)" />
    </svg>
  )
}

function Chevron() {
  return (
    <svg className="home-chevron" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  )
}
