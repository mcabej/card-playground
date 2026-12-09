import { useState, type FormEvent } from 'react'
import { isRoomId, newRoomId } from '../../shared/protocol.ts'
import { saveName, savedName } from '../game/identity.ts'
import { navigate } from '../game/router.ts'

export function HomePage() {
  const [name, setName] = useState(savedName)
  const [code, setCode] = useState('')
  const cleanCode = code.trim().toLowerCase()

  const create = (event: FormEvent) => {
    event.preventDefault()
    saveName(name.trim())
    navigate(`/r/${newRoomId()}`)
  }

  const join = (event: FormEvent) => {
    event.preventDefault()
    if (!isRoomId(cleanCode)) return
    saveName(name.trim())
    navigate(`/r/${cleanCode}`)
  }

  return (
    <main className="home">
      <div className="home-card">
        <h1 className="home-title">Card Playground</h1>
        <p className="home-lead">Make a room, send the link to the other player, and play on the same table.</p>

        <form onSubmit={create} className="home-form">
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
          <button type="submit" className="btn btn-primary btn-block" disabled={!name.trim()}>
            Create game room
          </button>
        </form>

        <form onSubmit={join} className="home-join">
          <input
            className="input"
            value={code}
            maxLength={12}
            placeholder="Room code"
            aria-label="Room code"
            autoCapitalize="none"
            autoCorrect="off"
            onChange={(event) => setCode(event.target.value)}
          />
          <button type="submit" className="btn" disabled={!name.trim() || !isRoomId(cleanCode)}>
            Join
          </button>
        </form>

        {/* No name needed: both seats are yours, and nothing leaves this tab. */}
        <div className="home-practice">
          <button type="button" className="btn btn-block" onClick={() => navigate('/local')}>
            Practice alone
          </button>
          <p className="home-note">Play both sides in this tab. Nothing is shared or saved online.</p>
        </div>
        <div className="home-practice">
          <button type="button" className="btn btn-ghost" onClick={() => navigate('/admin')}>
            Playtest Hub
          </button>
          <p className="home-note">Review saved playtest notes, results, scenarios, and logs.</p>
        </div>
      </div>
    </main>
  )
}
