import { useId, useMemo } from 'react'
import {
  GAME_SETTING_INFO,
  SEATS,
  SETTING_CHOICES,
  settingPreview,
  type Action,
  type GameSetting,
  type GameState,
  type Seat,
  type SettingPreview,
} from '../../shared/game.ts'

// Changing the row count has its own confirmation when cards would move.
type Setting = Exclude<GameSetting, 'rowCount'>

/** A choice: a number, or null for "Board limit" (the team size only). */
type Choice = number | null

const choicesOf = (setting: Setting): Choice[] => [...(setting === 'teamSize' ? [null] : []), ...SETTING_CHOICES[setting]]

const cards = (n: number) => (n === 1 ? '1 card' : `${n} cards`)

/**
 * What a choice would do, in a few words, or null when it changes nothing for a card or a player.
 * Built only from the engine's dry run, so it says what the engine will do.
 */
function effectText(preview: SettingPreview | null, name: (seat: Seat) => string): string | null {
  if (!preview) return null
  const parts: string[] = []
  // "3 cards back to the team (Ann: 2, Ben: 1)", or just "(Ann)" when they are all one player's.
  const counted = (per: Record<Seat, number>, what: (total: number) => string) => {
    const seats = SEATS.filter((seat) => per[seat] > 0)
    if (seats.length === 0) return []
    const who = seats.length === 1 ? name(seats[0]) : seats.map((seat) => `${name(seat)}: ${per[seat]}`).join(', ')
    const total = per.p1 + per.p2
    return [`${cards(total)} ${what(total)} (${who})`]
  }
  parts.push(...counted(preview.benched, () => 'back to the team'))
  parts.push(...counted(preview.moved, (total) => (total === 1 ? 'moves along its row' : 'move along their rows')))
  const players = (seats: Seat[], one: (name: string) => string, both: string) =>
    seats.length === 0 ? [] : [seats.length === 2 ? both : one(name(seats[0]))]
  parts.push(...players(preview.draftsDone, (who) => `ends ${who}'s draft`, 'ends both drafts'))
  parts.push(...players(preview.boardsFull, (who) => `no room left on ${who}'s board`, 'no room left on either board'))
  if (preview.energy > 0 || preview.energyUnseen > 0) {
    // A player's view can't see these cards' energy: say how many the change may reach.
    const unseen = preview.energyUnseen > 0 ? `up to ${preview.energyUnseen} face-down ${preview.energyUnseen === 1 ? 'card' : 'cards'}` : ''
    parts.push(preview.energy > 0 ? `${cards(preview.energy)} change energy${unseen ? `, and ${unseen}` : ''}` : `${unseen} change energy`)
  }
  return parts.length === 0 ? null : parts.join('; ')
}

function settingNote(state: GameState, setting: Setting): string {
  const limitRuleOff = !state.rules.boardLimit
  const about: Record<Setting, string> = {
    slotsPerRow: "Fewer slots shift cards along their row. Cards that no longer fit go back to their owner's team.",
    boardLimit: limitRuleOff
      ? `The board limit rule is off, so the limit stops nobody joining the board. ${
          state.teamSize === null ? 'It still sets how many each player drafts.' : "A team size is set, so it doesn't change the draft either."
        }`
      : "A lower limit takes nobody off the board; a player at or over it can't add anyone.",
    teamSize: 'Applies now, to this draft. Nobody loses a character, and nobody is moved to the battle.',
    startEnergy:
      'For the next game and new cards. It also changes every card not drafted yet (in the pool, a deck or dealt choices) whose energy is still the old starting energy. Drafted cards keep theirs.',
    turnEnergy: state.turnMarker
      ? 'From the next time the turn passes: nobody gains energy now.'
      : 'Start the turn marker above to give players energy each turn.',
  }
  return about[setting]
}

interface Props {
  setting: Setting
  state: GameState
  dispatch: (action: Action) => void
}

const label = (choice: Choice) => (choice === null ? 'Board limit' : String(choice))

/**
 * The dotted choices, with runs of neighbours that do the same thing merged: "1–3: ends Player 1's draft".
 * Every dotted choice is in exactly one line.
 */
function effectLines(setting: Setting, effects: Map<Choice, string>): { choices: string; text: string }[] {
  const lines: { from: Choice; to: Choice; text: string }[] = []
  let previous: Choice | undefined
  for (const choice of choicesOf(setting)) {
    const text = effects.get(choice)
    const last = lines.at(-1)
    // Only numbers next to each other share a line; "Board limit" always has its own.
    if (text && last && last.text === text && previous === last.to && choice !== null && last.to !== null) last.to = choice
    else if (text) lines.push({ from: choice, to: choice, text })
    previous = choice
  }
  return lines.map(({ from, to, text }) => ({ choices: from === to ? label(from) : `${label(from)}–${label(to)}`, text }))
}

/** Shows the engine's preview next to choices that would affect cards or players. */
export function SettingControl({ setting, state, dispatch }: Props) {
  const info = GAME_SETTING_INFO[setting]
  const noteId = useId()
  const value = state[setting]
  const effects = useMemo(() => {
    const name = (seat: Seat) => state.players[seat].name
    const choices = new Map<Choice, string>()
    for (const choice of choicesOf(setting)) {
      if (choice === state[setting]) continue
      const text = effectText(settingPreview(state, setting, choice), name)
      if (text) choices.set(choice, text)
    }
    return choices
  }, [setting, state])
  const lines = effectLines(setting, effects)
  return (
    <section className="settings-row">
      <div className="settings-head">
        <h3 className="sheet-subheading">{info.name}</h3>
        {value === null && <span className="settings-value">{state.boardLimit} (board limit)</span>}
      </div>
      {setting !== 'slotsPerRow' && <p className="settings-description">{info.description}</p>}
      <div className="segmented settings-choices" role="group" aria-label={info.name} aria-describedby={noteId}>
        {choicesOf(setting).map((choice) => {
          const active = value === choice
          // The current value is never dotted: the engine would refuse it as no change.
          const effect = active ? undefined : effects.get(choice)
          return (
            <button
              key={label(choice)}
              type="button"
              className={[choice === null ? 'settings-choice-wide' : '', active ? 'is-active' : '', effect ? 'has-effect' : '']
                .filter(Boolean)
                .join(' ')}
              aria-pressed={active}
              aria-label={effect ? `${label(choice)}: ${effect}` : undefined}
              title={effect}
              onClick={() => dispatch({ type: 'setSetting', setting, value: choice })}
            >
              {label(choice)}
            </button>
          )
        })}
      </div>
      <div id={noteId} className="sheet-note settings-note">
        <p>{settingNote(state, setting)}</p>
        {lines.length > 0 && (
          <ul className="settings-effects">
            {lines.map((line) => (
              <li key={line.choices}>
                <span className="settings-mark" aria-hidden="true" /> <strong>{line.choices}:</strong> {line.text}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
