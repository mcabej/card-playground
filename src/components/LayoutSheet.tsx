import { useEffect, useState, type FormEvent } from 'react'
import {
  cleanZoneName,
  LAYOUT_LIMITS,
  ROW_COUNT_CHOICES,
  ROW_KINDS,
  SEAT_PILE_KINDS,
  SEATS,
  SHARED_PILE_KINDS,
  ZONE_KINDS,
  zoneId,
  type Action,
  type GameState,
  type SeatPileKind,
  type SeatZoneKind,
  type SharedPileKind,
  type ZoneKind,
} from '../../shared/game.ts'

interface Props {
  state: GameState
  dispatch: (action: Action) => void
  onClose: () => void
}

/** A change that moves cards off the table's layout, waiting for the player to confirm it. */
type Pending = { kind: 'rows'; value: number } | { kind: 'pile'; pile: SeatPileKind; on: boolean; secret: boolean }

/** What each zone is for, beside its name field. The extra piles are named in their own section. */
const ZONE_HINTS: Partial<Record<ZoneKind, string>> = {
  vanguard: 'Row 1, the front row, nearest the middle of the table',
  rearguard: 'Row 2',
  support: 'Row 3, the back row with three rows',
  team: 'Drafted characters not on the board yet',
  defeated: 'Characters out of the game',
  pool: "The shared pool in Take turns, and each player's hidden pool in Draw & keep",
  deck: "Each player's deck in Own deck",
  offer: 'The cards drawn to keep one from, in Draw & keep',
}

const NAMED_KINDS = ZONE_KINDS.filter((kind) => ZONE_HINTS[kind] !== undefined)

/** The table's layout for both players: how many rows, what each zone is called, and the extra piles. */
export function LayoutSheet({ state, dispatch, onClose }: Props) {
  const [pending, setPending] = useState<Pending | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const team = state.zoneNames.team

  const setRows = (value: number) => {
    if (value === state.rowCount) return setPending(null)
    // Fewer rows with cards in the ones taken away: say where they go first.
    if (cardsPerSeat(state, rowsTakenAway(state, value)).total > 0) return setPending({ kind: 'rows', value })
    setPending(null)
    dispatch({ type: 'setSetting', setting: 'rowCount', value })
  }

  const setSeatPile = (pile: SeatPileKind, on: boolean, secret: boolean) => {
    const before = state.piles[pile]
    // The game empties a pile that is taken away, or a secret one made open, into its owner's team.
    const emptying = before.on && (!on || (before.secret && !secret))
    if (emptying && cardsPerSeat(state, [pile]).total > 0) return setPending({ kind: 'pile', pile, on, secret })
    setPending(null)
    dispatch({ type: 'setPile', pile, on, secret })
  }

  const confirm = () => {
    if (!pending) return
    if (pending.kind === 'rows') dispatch({ type: 'setSetting', setting: 'rowCount', value: pending.value })
    else dispatch({ type: 'setPile', pile: pending.pile, on: pending.on, secret: pending.secret })
    setPending(null)
  }

  const rowNames = ROW_KINDS.slice(0, state.rowCount).map((kind) => state.zoneNames[kind])
  const pendingRows = pending?.kind === 'rows' ? pending.value : null
  const shownRows = pendingRows ?? state.rowCount

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet layout-sheet" role="dialog" aria-label="Layout" onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name">Layout</h2>
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Close
          </button>
        </header>
        <div className="sheet-body">
          <p>Changes apply to both players straight away, and show in the game log.</p>

          <h3 className="sheet-subheading">Rows on each side</h3>
          <div className="segmented segmented-wide" role="group" aria-label="Rows on each side">
            {ROW_COUNT_CHOICES.map((count) => (
              <button
                key={count}
                type="button"
                className={count === shownRows ? 'is-active' : ''}
                aria-pressed={count === state.rowCount}
                onClick={() => setRows(count)}
              >
                {count === 1 ? '1 row' : `${count} rows`}
              </button>
            ))}
          </div>
          <p className="sheet-hint layout-hint">
            Now: {rowNames.join(', ')}, front to back, {state.slotsPerRow === 1 ? '1 slot' : `${state.slotsPerRow} slots`} each. A
            new row starts empty. A row taken away sends its cards to their owner's {team}.
          </p>
          {state.rules.boardLimit && shownRows * state.slotsPerRow > state.boardLimit && (
            <p className="sheet-hint layout-hint">
              The board limit counts every row together: still at most {state.boardLimit} characters on each side, however many
              rows and slots there are. Table rules can switch it off.
            </p>
          )}
          {pending?.kind === 'rows' && (
            <Confirm
              text={rowsWarning(state, pending.value, team)}
              action={pending.value === 1 ? 'Use 1 row' : `Use ${pending.value} rows`}
              onConfirm={confirm}
              onCancel={() => setPending(null)}
            />
          )}

          <h3 className="sheet-subheading">Each player's extra piles</h3>
          <p className="sheet-hint layout-hint">A hand, a discard pile: each player gets their own, shown beside the board.</p>
          <ul className="layout-piles">
            {SEAT_PILE_KINDS.map((pile) => {
              const { on, secret } = state.piles[pile]
              const name = state.zoneNames[pile]
              return (
                <li key={pile} className="layout-pile">
                  <NameField state={state} kind={pile} label={`Pile ${SEAT_PILE_KINDS.indexOf(pile) + 1}`} dispatch={dispatch} />
                  <OnOff name={name} on={on} onChange={(next) => setSeatPile(pile, next, secret)} />
                  <div className="segmented segmented-wide" role="group" aria-label={`Who sees ${name}`}>
                    {[false, true].map((option) => (
                      <button
                        key={String(option)}
                        type="button"
                        className={option === secret ? 'is-active' : ''}
                        aria-pressed={option === secret}
                        onClick={() => setSeatPile(pile, on, option)}
                      >
                        {option ? 'Secret' : 'Open'}
                      </button>
                    ))}
                  </div>
                  <p className="sheet-hint layout-hint">
                    {secret
                      ? 'Secret: only its owner sees the cards. The other player sees how many there are.'
                      : 'Open: both players see the cards.'}
                  </p>
                  {pending?.kind === 'pile' && pending.pile === pile && (
                    <Confirm
                      text={pileWarning(state, pile, pending.on, team)}
                      action={pending.on ? `Make ${name} open` : `Take away ${name}`}
                      onConfirm={confirm}
                      onCancel={() => setPending(null)}
                    />
                  )}
                </li>
              )
            })}
          </ul>

          <h3 className="sheet-subheading">Shared piles</h3>
          <p className="sheet-hint layout-hint">
            On the table for both players, who can both take from them. They are always open: a secret one would hide its cards from
            everyone.
          </p>
          <ul className="layout-piles">
            {SHARED_PILE_KINDS.map((pile) => (
              <SharedPile key={pile} state={state} pile={pile} dispatch={dispatch} />
            ))}
          </ul>

          <h3 className="sheet-subheading">Names</h3>
          <p className="sheet-hint layout-hint">
            One line, up to {LAYOUT_LIMITS.name} characters. Two zones can't share a name, so the game log stays clear.
          </p>
          <ul className="layout-names">
            {NAMED_KINDS.map((kind) => {
              const row = ROW_KINDS.indexOf(kind as (typeof ROW_KINDS)[number])
              const unused = row >= state.rowCount ? ' (not in use)' : ''
              return (
                <li key={kind}>
                  <NameField state={state} kind={kind} label={`${ZONE_HINTS[kind]}${unused}`} dispatch={dispatch} />
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </div>
  )
}

function SharedPile({ state, pile, dispatch }: { state: GameState; pile: SharedPileKind; dispatch: (action: Action) => void }) {
  const { on } = state.piles[pile]
  const name = state.zoneNames[pile]
  const count = state.zones[pile].length
  // The game takes a shared pile away only once it is empty: it has no owner to give the cards back to.
  const stuck = on && count > 0
  return (
    <li className="layout-pile">
      <NameField state={state} kind={pile} label={`Shared pile ${SHARED_PILE_KINDS.indexOf(pile) + 1}`} dispatch={dispatch} />
      <OnOff name={name} on={on} offDisabled={stuck} onChange={(next) => dispatch({ type: 'setPile', pile, on: next })} />
      {stuck && (
        <p className="sheet-hint layout-hint">
          To take it away, first move its {count === 1 ? 'card' : `${count} cards`} out: a shared pile has no owner to give them
          back to.
        </p>
      )}
    </li>
  )
}

function OnOff({ name, on, offDisabled = false, onChange }: { name: string; on: boolean; offDisabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="segmented segmented-wide" role="group" aria-label={`${name} in use`}>
      {[false, true].map((option) => (
        <button
          key={String(option)}
          type="button"
          className={option === on ? 'is-active' : ''}
          aria-pressed={option === on}
          disabled={!option && offDisabled}
          onClick={() => option !== on && onChange(option)}
        >
          {option ? 'On' : 'Off'}
        </button>
      ))}
    </div>
  )
}

function Confirm({ text, action, onConfirm, onCancel }: { text: string; action: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="layout-confirm" role="alert">
      <p>{text}</p>
      <div className="layout-confirm-buttons">
        <button type="button" className="btn btn-primary" onClick={onConfirm}>
          {action}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

interface NameFieldProps {
  state: GameState
  kind: ZoneKind
  label: string
  dispatch: (action: Action) => void
}

/** One zone's name: typed freely, sent only once the game would take it, with the reason when it would not. */
function NameField({ state, kind, label, dispatch }: NameFieldProps) {
  const current = state.zoneNames[kind]
  // Null while not being edited, so a rename by the other player shows straight away.
  const [draft, setDraft] = useState<string | null>(null)
  const changed = draft !== null && cleanZoneName(draft) !== current
  const problem = changed ? nameProblem(state, kind, draft) : null

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!changed) return setDraft(null)
    if (problem) return
    dispatch({ type: 'renameZone', kind, name: cleanZoneName(draft)! })
    setDraft(null)
  }

  return (
    <form className="layout-name" onSubmit={save}>
      <label className="form-field">
        <span className="field-label">{label}</span>
        <span className="layout-name-row">
          <input
            className="input"
            value={draft ?? current}
            maxLength={LAYOUT_LIMITS.name}
            enterKeyHint="done"
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
          />
          <button type="submit" className="btn" disabled={!changed || problem !== null}>
            Rename
          </button>
        </span>
      </label>
      {problem && (
        <p className="sheet-note markers-error" role="alert">
          {problem}
        </p>
      )}
    </form>
  )
}

/** Why the game would refuse this name, in words; null when it would take it. */
function nameProblem(state: GameState, kind: ZoneKind, text: string): string | null {
  const name = cleanZoneName(text)
  if (!name) return text.trim() ? `A name can be up to ${LAYOUT_LIMITS.name} characters.` : "A name can't be empty."
  const other = ZONE_KINDS.find((k) => k !== kind && state.zoneNames[k].toLowerCase() === name.toLowerCase())
  if (other) return `"${state.zoneNames[other]}" is already the name of another zone. Two can't share a name, or the log would be unclear.`
  return null
}

/** The rows of each side a smaller row count takes away. */
function rowsTakenAway(state: GameState, count: number): SeatZoneKind[] {
  return ROW_KINDS.slice(count, state.rowCount)
}

/** How many cards each player has in these kinds of zone, and in all. */
function cardsPerSeat(state: GameState, kinds: readonly SeatZoneKind[]) {
  const bySeat = SEATS.map((seat) => ({
    seat,
    count: kinds.reduce((sum, kind) => sum + state.zones[zoneId(seat, kind)].length, 0),
  }))
  return { bySeat, total: bySeat.reduce((sum, { count }) => sum + count, 0) }
}

/** "Josh: 2, Sam: 1": whose cards move, by name. */
function whose(state: GameState, kinds: readonly SeatZoneKind[]): string {
  return cardsPerSeat(state, kinds)
    .bySeat.filter(({ count }) => count > 0)
    .map(({ seat, count }) => `${state.players[seat].name}: ${count}`)
    .join(', ')
}

function rowsWarning(state: GameState, count: number, team: string): string {
  const kinds = rowsTakenAway(state, count)
  const names = kinds.map((kind) => state.zoneNames[kind]).join(' and ')
  const total = cardsPerSeat(state, kinds).total
  const cards = total === 1 ? '1 character' : `${total} characters`
  return `This takes away ${names} on both sides. ${cards} there (${whose(state, kinds)}) ${total === 1 ? 'goes' : 'go'} to their owner's ${team}, ready to play again.`
}

function pileWarning(state: GameState, pile: SeatPileKind, stayingOn: boolean, team: string): string {
  const name = state.zoneNames[pile]
  const total = cardsPerSeat(state, [pile]).total
  const cards = total === 1 ? '1 card' : `${total} cards`
  const who = whose(state, [pile])
  if (stayingOn) {
    return `Making ${name} open first moves its ${cards} (${who}) to their owner's ${team}, still face down to the other player, so none turns face up.`
  }
  const hidden = state.piles[pile].secret ? ', still face down to the other player' : ''
  return `Taking away ${name} moves its ${cards} (${who}) to their owner's ${team}${hidden}.`
}
