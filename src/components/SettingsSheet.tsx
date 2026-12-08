import { useEffect, useId, type ReactNode } from 'react'
import {
  ALL_ZONES,
  BOARD_LIMIT_CHOICES,
  boardCount,
  draftedCount,
  draftSize,
  GAME_SETTING_INFO,
  GAME_SETTINGS,
  isRowZone,
  ROW_COUNT_CHOICES,
  SEATS,
  SLOT_CHOICES,
  START_ENERGY_CHOICES,
  TEAM_SIZE_CHOICES,
  TURN_ENERGY_CHOICES,
  zoneOwner,
  type Action,
  type GameSetting,
  type GameState,
  type Seat,
} from '../../shared/game.ts'

interface Props {
  state: GameState
  dispatch: (action: Action) => void
  onClose: () => void
}

// Every setting needs its list here, so a new one can't be forgotten.
const CHOICES: Record<GameSetting, readonly number[]> = {
  slotsPerRow: SLOT_CHOICES,
  boardLimit: BOARD_LIMIT_CHOICES,
  teamSize: TEAM_SIZE_CHOICES,
  startEnergy: START_ENERGY_CHOICES,
  rowCount: ROW_COUNT_CHOICES,
  turnEnergy: TURN_ENERGY_CHOICES,
}

// The layout screen owns the rows: the table can't draw a third one yet.
const SHOWN = GAME_SETTINGS.filter((setting) => setting !== 'rowCount')

/**
 * How many of each player's cards would go to their team with `slots` slots per row. The engine
 * packs a row's cards into the slots left and sends the rest to the team, so it is what is over.
 * Row cards are face up, so this player's view counts them all.
 */
function benchedBySlots(state: GameState, slots: number): Record<Seat, number> {
  const out: Record<Seat, number> = { p1: 0, p2: 0 }
  for (const zone of ALL_ZONES.filter(isRowZone)) {
    out[zoneOwner(zone)!] += Math.max(0, state.zones[zone].length - slots)
  }
  return out
}

const cards = (n: number) => (n === 1 ? '1 card' : `${n} cards`)

/** The numbers designers turn mid-game: one tap each, for both players at once. */
export function SettingsSheet({ state, dispatch, onClose }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const set = (setting: GameSetting, value: number | null) => dispatch({ type: 'setSetting', setting, value })
  const name = (seat: Seat) => state.players[seat].name

  // What each setting would do now, worked out from the table as it is.
  const notes: Record<GameSetting, ReactNode> = {
    slotsPerRow: slotsNote(state, name),
    boardLimit: boardLimitNote(state, name),
    teamSize: teamSizeNote(state, name),
    startEnergy:
      'From the next game, and for new cards. Cards still in the pool or a deck change now too, unless someone changed their energy. Drafted cards keep theirs.',
    rowCount: null,
    turnEnergy: state.turnMarker
      ? 'From the next time the turn passes: nobody gains energy now.'
      : 'The turn marker is not on, so this does nothing yet. Start it in Trackers & turns.',
  }

  // A choice that would move or stop a card is marked, and its note says what happens.
  const marked = (setting: GameSetting, value: number): boolean => {
    if (setting === 'slotsPerRow') return SEATS.some((seat) => benchedBySlots(state, value)[seat] > 0)
    if (setting === 'boardLimit') return state.rules.boardLimit && SEATS.some((seat) => boardCount(state, seat) > value)
    // Reaching the new size ends a draft, so equal counts too, but only below where it ends now.
    if (setting === 'teamSize') return value < draftSize(state) && SEATS.some((seat) => draftedCount(state, seat) >= value)
    return false
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet settings-sheet" role="dialog" aria-label="Settings" onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name">Settings</h2>
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Close
          </button>
        </header>
        <div className="sheet-body">
          <p>One tap changes it for both players, straight away. The game log says who changed what.</p>
          {SHOWN.map((setting) => (
            <SettingRow
              key={setting}
              setting={setting}
              value={state[setting]}
              boardLimit={state.boardLimit}
              note={notes[setting]}
              marked={(value) => marked(setting, value)}
              onSet={(value) => set(setting, value)}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

interface RowProps {
  setting: GameSetting
  value: number | null
  boardLimit: number
  note: ReactNode
  marked: (value: number) => boolean
  onSet: (value: number | null) => void
}

function SettingRow({ setting, value, boardLimit, note, marked, onSet }: RowProps) {
  const info = GAME_SETTING_INFO[setting]
  const noteId = useId()
  return (
    <section className="settings-row">
      <div className="settings-head">
        <h3 className="sheet-subheading">{info.name}</h3>
        <span className="settings-value">{value === null ? `${boardLimit} (board limit)` : value}</span>
      </div>
      <p className="settings-description">{info.description}</p>
      <div className="segmented settings-choices" role="group" aria-label={info.name} aria-describedby={note ? noteId : undefined}>
        {setting === 'teamSize' && (
          // Unset: the team follows the board limit. The engine takes null only for the team size.
          <button
            type="button"
            className={`settings-choice-wide${value === null ? ' is-active' : ''}`}
            aria-pressed={value === null}
            onClick={() => onSet(null)}
          >
            Board limit
          </button>
        )}
        {CHOICES[setting].map((option) => {
          const active = value === option
          const flagged = !active && marked(option)
          return (
            <button
              key={option}
              type="button"
              className={`${active ? 'is-active' : ''}${flagged ? ' has-effect' : ''}`}
              aria-pressed={active}
              title={flagged ? 'Moves or stops cards: see below' : undefined}
              onClick={() => onSet(option)}
            >
              {option}
            </button>
          )
        })}
      </div>
      {note && (
        <p id={noteId} className="sheet-note settings-note">
          {note}
        </p>
      )}
    </section>
  )
}

type NameOf = (seat: Seat) => string

/** Who would lose cards from the board, for the smallest choices that do it. */
function slotsNote(state: GameState, name: NameOf): ReactNode {
  const hurting = SLOT_CHOICES.filter((n) => n < state.slotsPerRow && SEATS.some((seat) => benchedBySlots(state, n)[seat] > 0))
  if (hurting.length === 0) return 'Fewer slots packs the cards in a row together. Right now every card would still fit.'
  const highest = hurting.at(-1)!
  const lowest = hurting[0]
  const say = (n: number) => {
    const benched = benchedBySlots(state, n)
    const who = SEATS.filter((seat) => benched[seat] > 0).map((seat) => `${benched[seat]} from ${name(seat)}`)
    return `${n === 1 ? '1 slot' : `${n} slots`} moves ${cards(benched.p1 + benched.p2)} (${who.join(', ')})`
  }
  const parts = highest === lowest ? [say(highest)] : [say(highest), say(lowest)]
  return (
    <>
      <span className="settings-mark" aria-hidden="true" /> Fewer slots packs each row; cards that no longer fit go back to
      their owner's team. {parts.join('; ')}.
    </>
  )
}

function boardLimitNote(state: GameState, name: NameOf): ReactNode {
  const draft = state.teamSize === null ? ' With no team size set, the draft also ends at this many.' : ''
  if (!state.rules.boardLimit) {
    return state.teamSize === null
      ? 'The board limit rule is off, so this only sets how many each player drafts. Turn the rule on in Table rules.'
      : 'The board limit rule is off and a team size is set, so this does nothing until the rule is back on (Table rules).'
  }
  const counts = SEATS.map((seat) => {
    const count = boardCount(state, seat)
    return `${name(seat)} has ${count}${count > state.boardLimit ? ' (over the limit)' : ''}`
  }).join(', ')
  return (
    <>
      On the board: {counts}. <span className="settings-mark" aria-hidden="true" /> A lower limit takes nobody off; no
      one new joins until a player is under it.{draft}
    </>
  )
}

function teamSizeNote(state: GameState, name: NameOf): ReactNode {
  const counts = SEATS.map((seat) => `${name(seat)} has ${draftedCount(state, seat)}`).join(', ')
  return (
    <>
      Applies now, to this draft. Drafted so far: {counts}. <span className="settings-mark" aria-hidden="true" /> A smaller
      team ends that player's draft: nobody loses a character, and nobody is moved to the battle.
    </>
  )
}
