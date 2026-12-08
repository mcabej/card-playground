import { useState, type FormEvent, type ReactNode } from 'react'
import { otherSeat, type Seat } from '../../shared/game.ts'
import { Board } from '../components/Board.tsx'
import { playerToken, saveName, savedName } from '../game/identity.ts'
import { navigate } from '../game/router.ts'
import { useRoomGame, type RoomConnection } from '../game/useRoomGame.ts'

interface Props {
  roomId: string
  devBadge?: ReactNode
}

/** A shared game room. Asks for a name first if this browser doesn't have one yet. */
export function RoomPage({ roomId, devBadge }: Props) {
  const [name, setName] = useState(savedName)
  if (!name) return <NameForm onDone={setName} />
  return <RoomView roomId={roomId} name={name} devBadge={devBadge} />
}

function RoomView({ roomId, name, devBadge }: Props & { name: string }) {
  const [token] = useState(playerToken)
  const room = useRoomGame(roomId, token, name)

  if (room.status === 'full') {
    return (
      <Message title="This room is full">
        Two players have already joined room <strong>{roomId}</strong>.
      </Message>
    )
  }
  if (!room.game || !room.seat) {
    return <Message title="Joining room…">Connecting to room {roomId}.</Message>
  }

  return (
    <Board
      game={room.game}
      seat={room.seat}
      toolbar={
        <>
          {devBadge}
          <RoomStatus room={room} seat={room.seat} roomId={roomId} />
        </>
      }
    />
  )
}

function RoomStatus({ room, seat, roomId }: { room: RoomConnection; seat: Seat; roomId: string }) {
  const opponent = otherSeat(seat)
  const joined = room.taken.includes(opponent)
  const online = room.online.includes(opponent)
  const theirName = room.game!.state.players[opponent].name

  return (
    <div className="room-status">
      {room.status === 'reconnecting' && <span className="presence is-warning">Reconnecting…</span>}
      {joined ? (
        <span className={`presence${online ? ' is-online' : ''}`} title={`${theirName} ${online ? 'online' : 'offline'}`}>
          <span className="presence-name">{theirName}</span> {online ? 'online' : 'offline'}
        </span>
      ) : (
        // One button says both that player 2 is missing and how to get them in, so the top bar fits on one line.
        <button type="button" className="btn btn-primary" title="Copy invite link" onClick={() => copyLink(roomId)}>
          Invite player 2
        </button>
      )}
      <span className="room-code" title="Room code">
        Room {roomId}
      </span>
    </div>
  )
}

async function copyLink(roomId: string) {
  const url = `${window.location.origin}/r/${roomId}`
  try {
    await navigator.clipboard.writeText(url)
  } catch {
    // The clipboard needs https or localhost; on a plain LAN address, show the link instead.
    window.prompt('Copy this link and send it to the other player:', url)
  }
}

function NameForm({ onDone }: { onDone: (name: string) => void }) {
  const [name, setName] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const clean = name.trim()
    if (!clean) return
    saveName(clean)
    onDone(clean)
  }
  return (
    <main className="home">
      <form className="home-card home-form" onSubmit={submit}>
        <h1 className="home-title">Join the game</h1>
        <label className="field-label" htmlFor="join-name">
          Your name
        </label>
        <input
          id="join-name"
          className="input"
          value={name}
          maxLength={20}
          autoFocus
          autoComplete="nickname"
          onChange={(event) => setName(event.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-block" disabled={!name.trim()}>
          Join
        </button>
      </form>
    </main>
  )
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="home">
      <div className="home-card">
        <h1 className="home-title">{title}</h1>
        <p className="home-lead">{children}</p>
        <button type="button" className="btn btn-block" onClick={() => navigate('/')}>
          Back to start
        </button>
      </div>
    </main>
  )
}
