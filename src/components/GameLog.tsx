import { otherSeat, type GameState, type Seat } from '../../shared/game.ts'

/** Everything that happened, newest first. */
export function GameLog({ state, seat }: { state: GameState; seat: Seat }) {
  const me = state.players[seat].name
  const them = state.players[otherSeat(seat)].name
  return (
    <section className="log">
      <h3 className="zone-label">Game log</h3>
      <ol>
        {state.log
          .slice()
          .reverse()
          .map((entry) => (
            <li key={entry.id}>
              <strong>{entry.seat === seat ? me : them}</strong> {entry.text}
            </li>
          ))}
      </ol>
    </section>
  )
}
