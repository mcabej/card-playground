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

  return (
    <Board
      game={game}
      seat={seat}
      showHidden={showHidden}
      toolbar={switcher}
      menuItems={[
        { label: 'Show hidden cards', checked: showHidden, onSelect: () => setShowHidden((on) => !on) },
        { label: 'Save to Playtest Hub', onSelect: () => setSaveOpen(true) },
      ]}
      menuSheet={saveOpen ? <SavePracticeSheet buildPracticeArchive={game.buildPracticeArchive} onClose={closeSave} /> : null}
    />
  )
}
