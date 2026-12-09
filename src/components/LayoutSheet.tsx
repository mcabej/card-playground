import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import {
  cleanZoneName,
  LAYOUT_LIMITS,
  PILE_KINDS,
  ROW_COUNT_CHOICES,
  ROW_KINDS,
  rowsRemoved,
  sawPileChange,
  sawRowChange,
  SEAT_PILE_KINDS,
  SEATS,
  seenPileChange,
  seenRowChange,
  SHARED_PILE_KINDS,
  ZONE_KINDS,
  type Action,
  type GameState,
  type LayoutCardCounts,
  type PileKind,
  type SeatPileKind,
  type SeenPileChange,
  type SeenRowChange,
  type SharedPileKind,
  type ZoneKind,
} from '../../shared/game.ts'
import type { GameApi } from '../game/useLocalGame.ts'

interface Props {
  state: GameState
  dispatch: GameApi['dispatch']
  outcomeOf: GameApi['outcomeOf']
  onClose: () => void
}

type PileChange = { on: boolean } | { secret: boolean }
type Pending =
  | { kind: 'rows'; value: number; seen: SeenRowChange }
  | { kind: 'pile'; pile: SeatPileKind; change: PileChange; seen: SeenPileChange }
type PileVisibility = `${SeatPileKind}-secret`
type LayoutControl = 'rows' | PileKind | PileVisibility
const visibilityControl = (pile: SeatPileKind): PileVisibility => `${pile}-secret`
const pileControl = (pile: SeatPileKind, change: PileChange): LayoutControl => 'secret' in change ? visibilityControl(pile) : pile
const LAYOUT_CONTROLS: readonly LayoutControl[] = ['rows', ...PILE_KINDS, ...SEAT_PILE_KINDS.map(visibilityControl)]
type LayoutFeedback = { kind: 'waiting'; id: number } | { kind: 'notice'; text: string }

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
export function LayoutSheet({ state, dispatch, outcomeOf, onClose }: Props) {
  const [pending, setPending] = useState<Pending | null>(null)
  const [feedback, setFeedback] = useState<Partial<Record<LayoutControl, LayoutFeedback>>>({})
  let settled: typeof feedback | undefined
  for (const where of LAYOUT_CONTROLS) {
    const request = feedback[where]
    if (request?.kind !== 'waiting') continue
    const outcome = outcomeOf(request.id)
    if (outcome !== 'waiting') {
      settled ??= { ...feedback }
      settled[where] = outcome === 'changed' ? undefined : { kind: 'notice', text: 'Change not applied. Check the table and try again.' }
    }
  }
  if (pending && !stillApplies(state, pending)) {
    setPending(null)
    const where = pending.kind === 'rows' ? 'rows' : pileControl(pending.pile, pending.change)
    settled ??= { ...feedback }
    settled[where] = { kind: 'notice', text: 'The table changed before you confirmed. Choose again to see what would move now.' }
  }
  if (settled) setFeedback(settled)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const team = state.zoneNames.team

  const send = (where: LayoutControl, action: Action) => {
    setPending(null)
    const id = dispatch(action)
    const next: LayoutFeedback = id === null ? { kind: 'notice', text: 'Change not sent. Reconnect and try again.' } : { kind: 'waiting', id }
    setFeedback((previous) => ({ ...previous, [where]: next }))
  }
  const clearNotice = (where: LayoutControl) => {
    setFeedback((previous) => previous[where]?.kind === 'notice' ? { ...previous, [where]: undefined } : previous)
  }
  const setRows = (value: number) => {
    clearNotice('rows')
    if (value === state.rowCount) return setPending(null)
    const seen = seenRowChange(state, value)
    if (seen.p1 + seen.p2 > 0) return setPending({ kind: 'rows', value, seen })
    send('rows', { type: 'setSetting', setting: 'rowCount', value, seen })
  }

  const setSeatPile = (pile: SeatPileKind, change: PileChange) => {
    const where = pileControl(pile, change)
    clearNotice(where)
    const { on, secret } = state.piles[pile]
    if ('on' in change ? change.on === on : change.secret === secret) {
      if (pending?.kind === 'pile' && pileControl(pending.pile, pending.change) === where) setPending(null)
      return
    }
    // Switching on or making secret cannot move cards. Both controls preserve the other setting.
    if ('on' in change ? change.on : change.secret) return send(where, { type: 'setPile', pile, ...change })
    const seen = seenPileChange(state, pile, change)
    if (seen.p1 + seen.p2 > 0) return setPending({ kind: 'pile', pile, change, seen })
    send(where, { type: 'setPile', pile, ...change, seen })
  }

  const confirm = () => {
    if (!pending || !stillApplies(state, pending)) return
    if (pending.kind === 'rows') send('rows', { type: 'setSetting', setting: 'rowCount', value: pending.value, seen: pending.seen })
    else send(pileControl(pending.pile, pending.change), { type: 'setPile', pile: pending.pile, ...pending.change, seen: pending.seen })
  }

  const rowNames = ROW_KINDS.slice(0, state.rowCount).map((kind) => state.zoneNames[kind])
  const pendingRows = pending?.kind === 'rows' ? pending.value : null
  const shownRows = pendingRows ?? state.rowCount
  const noticeFor = (where: LayoutControl) => {
    const status = feedback[where]
    return status?.kind === 'notice' ? <p className="sheet-note layout-notice" role="status">{status.text}</p> : null
  }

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
          {noticeFor('rows')}
          {pending?.kind === 'rows' && (
            <Confirm
              text={rowsWarning(state, pending.value, team, pending.seen)}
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
                  <OnOff name={name} on={on} onChange={(next) => setSeatPile(pile, { on: next })} />
                  {noticeFor(pile)}
                  <div className="segmented segmented-wide" role="group" aria-label={`Who sees ${name}`}>
                    {[false, true].map((option) => (
                      <button
                        key={String(option)}
                        type="button"
                        className={option === secret ? 'is-active' : ''}
                        aria-pressed={option === secret}
                        onClick={() => setSeatPile(pile, { secret: option })}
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
                  {noticeFor(visibilityControl(pile))}
                  {pending?.kind === 'pile' && pending.pile === pile && (
                    <Confirm
                      text={pileWarning(state, pile, 'secret' in pending.change, team, pending.seen)}
                      action={'secret' in pending.change ? `Make ${name} open` : `Take away ${name}`}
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
              <SharedPile key={pile} state={state} pile={pile} dispatch={dispatch} onToggle={(on) => send(pile, { type: 'setPile', pile, on })} notice={noticeFor(pile)} />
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

function SharedPile({ state, pile, dispatch, onToggle, notice }: {
  state: GameState
  pile: SharedPileKind
  dispatch: (action: Action) => void
  onToggle: (on: boolean) => void
  notice: ReactNode
}) {
  const { on } = state.piles[pile]
  const name = state.zoneNames[pile]
  const count = state.zones[pile].length
  // The game takes a shared pile away only once it is empty: it has no owner to give the cards back to.
  const stuck = on && count > 0
  return (
    <li className="layout-pile">
      <NameField state={state} kind={pile} label={`Shared pile ${SHARED_PILE_KINDS.indexOf(pile) + 1}`} dispatch={dispatch} />
      <OnOff name={name} on={on} offDisabled={stuck} onChange={(next) => next !== on && onToggle(next)} />
      {notice}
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
          onClick={() => onChange(option)}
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

function stillApplies(state: GameState, pending: Pending) {
  return pending.kind === 'rows'
    ? sawRowChange(state, pending.value, pending.seen)
    : sawPileChange(state, pending.pile, pending.change, pending.seen)
}

/** "Josh: 2, Sam: 1": whose cards move, by name. */
function whose(state: GameState, counts: LayoutCardCounts): string {
  return SEATS.filter((seat) => counts[seat] > 0)
    .map((seat) => `${state.players[seat].name}: ${counts[seat]}`)
    .join(', ')
}

function rowsWarning(state: GameState, count: number, team: string, seen: SeenRowChange): string {
  const names = rowsRemoved(state, count).map((kind) => state.zoneNames[kind]).join(' and ')
  const total = seen.p1 + seen.p2
  const cards = total === 1 ? '1 character' : `${total} characters`
  return `This takes away ${names} on both sides. ${cards} there (${whose(state, seen)}) ${total === 1 ? 'goes' : 'go'} to their owner's ${team}, ready to play again.`
}

function pileWarning(state: GameState, pile: SeatPileKind, stayingOn: boolean, team: string, seen: SeenPileChange): string {
  const name = state.zoneNames[pile]
  const total = seen.p1 + seen.p2
  const cards = total === 1 ? '1 card' : `${total} cards`
  const who = whose(state, seen)
  if (stayingOn) {
    return `Making ${name} open first moves its ${cards} (${who}) to their owner's ${team}, still face down to the other player, so none turns face up.`
  }
  const hidden = state.piles[pile].secret ? ', still face down to the other player' : ''
  return `Taking away ${name} moves its ${cards} (${who}) to their owner's ${team}${hidden}.`
}
