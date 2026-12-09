import { useCallback, useState } from 'react'
import type { Seat } from '../../shared/game.ts'
import { Board } from '../components/Board.tsx'
import { SavePracticeSheet } from '../components/SavePracticeSheet.tsx'
import { useLocalGame } from '../game/useLocalGame.ts'

/** Practice alone: the whole game in this tab, with a switch to play either side. */
export function LocalPage() {
  const [seat, setSeat] = useState<Seat>('p1')
  // Off by default, so practice looks like a real game until the player asks to see everything.
  const [showHidden, setShowHidden] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const closeSave = useCallback(() => setSaveOpen(false), [])
  const game = useLocalGame(seat)

  const practiceControls = (
    <div className="practice-controls">
      <div className="segmented practice-seat" role="group" aria-label="Play as" title="Whose side of the table you see">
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
      <button
        type="button"
        className={`btn practice-visibility${showHidden ? ' is-on' : ''}`}
        aria-label="Show hidden cards"
        aria-pressed={showHidden}
        title={showHidden ? 'Hide the cards this player can’t see' : 'Show the cards this player can’t see'}
        onClick={() => setShowHidden((on) => !on)}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path
            d="M1.5 9S4.2 3.8 9 3.8 16.5 9 16.5 9 13.8 14.2 9 14.2 1.5 9 1.5 9Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <circle cx="9" cy="9" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
          {!showHidden && <path d="M3 15 15 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />}
        </svg>
        <span className="topbar-label">Hidden cards</span>
      </button>
    </div>
  )

  return (
    <Board
      game={game}
      seat={seat}
      toolbar={practiceControls}
      showHidden={showHidden}
      menuItems={[
        { label: 'Save to Playtest Hub', description: 'Logged automatically. Save here to add saved scenarios', onSelect: () => setSaveOpen(true) },
      ]}
      menuSheet={saveOpen ? <SavePracticeSheet buildPracticeArchive={game.buildPracticeArchive} onClose={closeSave} /> : null}
    />
  )
}
