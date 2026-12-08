import { useState, type ReactNode } from 'react'
import type { Seat } from '../../shared/game.ts'
import { Board } from '../components/Board.tsx'
import { useLocalGame } from '../game/useLocalGame.ts'

/** Dev mode only: the whole game in this tab, with a switch to play either side. */
export function LocalPage({ devBadge }: { devBadge: (switcher: ReactNode) => ReactNode }) {
  const [seat, setSeat] = useState<Seat>('p1')
  const game = useLocalGame(seat)

  const switcher = (
    <div className="segmented" role="group" aria-label="Play as">
      {(['p1', 'p2'] as const).map((option) => (
        <button
          key={option}
          type="button"
          className={option === seat ? 'is-active' : ''}
          aria-pressed={option === seat}
          onClick={() => setSeat(option)}
        >
          {game.state.players[option].name}
        </button>
      ))}
    </div>
  )

  return <Board game={game} seat={seat} toolbar={devBadge(switcher)} />
}
