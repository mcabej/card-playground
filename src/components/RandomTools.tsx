import { useEffect, useId, useRef, useState } from 'react'
import {
  DIE_SIDES,
  findZone,
  isRowZone,
  MAX_DICE,
  otherSeat,
  seatLayout,
  zoneName,
  zoneOwner,
  type Action,
  type GameState,
  type PickFrom,
  type RandomResult,
  type Seat,
} from '../../shared/game.ts'

interface Props {
  state: GameState
  seat: Seat
  dispatch: (action: Action) => void
}

interface DiceChoice {
  count: number
  sides: number
}

const STORAGE_KEY = 'playground.dice'
const DEFAULT_DICE: DiceChoice = { count: 1, sides: 6 }

/** The dice this browser rolled last, so the quick button rolls them again, even after a reload. */
function readDice(): DiceChoice {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<DiceChoice> | null
    const count = saved?.count
    const sides = saved?.sides
    if (Number.isInteger(count) && count! >= 1 && count! <= MAX_DICE && DIE_SIDES.some((n) => n === sides)) {
      return { count: count!, sides: sides! }
    }
  } catch {
    // Unreadable or blocked storage: start from one d6.
  }
  return DEFAULT_DICE
}

function saveDice(choice: DiceChoice) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(choice))
  } catch {
    // Storage can be blocked (private browsing). The choice then lasts until reload.
  }
}

const diceName = ({ count, sides }: DiceChoice) => `${count}d${sides}`

/** Whether a seat has any card on its board rows, i.e. whether a pick from there can find one. */
function hasBoardCards(state: GameState, seat: Seat): boolean {
  return seatLayout(state, seat).rows.some((row) => state.zones[row.id].length > 0)
}

/**
 * The top bar's dice button: one tap rolls the last dice again; the arrow beside it opens the rest
 * (other dice, a coin, a random pick from the board).
 */
export function RandomControl({ state, seat, dispatch }: Props) {
  const [dice, setDice] = useState(readDice)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const arrow = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const them = state.players[otherSeat(seat)].name

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      arrow.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const choose = (choice: DiceChoice) => {
    setDice(choice)
    saveDice(choice)
  }
  // Every action here closes the panel, so the result banner has the table to itself.
  const act = (action: Action) => {
    dispatch(action)
    setOpen(false)
  }
  const picks: { from: PickFrom; label: string; can: boolean }[] = [
    { from: seat, label: 'My board', can: hasBoardCards(state, seat) },
    { from: otherSeat(seat), label: `${them}'s`, can: hasBoardCards(state, otherSeat(seat)) },
    { from: 'both', label: 'Both', can: hasBoardCards(state, seat) || hasBoardCards(state, otherSeat(seat)) },
  ]

  return (
    <div ref={root} className="random-control">
      <div className="random-split">
        <button
          type="button"
          className="btn random-roll"
          title={`Roll ${diceName(dice)}`}
          aria-label={`Roll ${diceName(dice)}`}
          onClick={() => dispatch({ type: 'rollDice', ...dice })}
        >
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <rect x="2" y="2" width="14" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <circle cx="6" cy="6" r="1.4" fill="currentColor" />
            <circle cx="9" cy="9" r="1.4" fill="currentColor" />
            <circle cx="12" cy="12" r="1.4" fill="currentColor" />
          </svg>
          {diceName(dice)}
        </button>
        <button
          ref={arrow}
          type="button"
          className="btn random-more"
          aria-label="Dice, coin and random pick"
          title="Dice, coin and random pick"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((open) => !open)}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {open && (
        <div id={panelId} className="random-panel" role="group" aria-label="Dice, coin and random pick">
          <h3 className="sheet-subheading">Dice</h3>
          <div className="random-dice-row">
            <div className="random-count" role="group" aria-label="How many dice">
              <button
                type="button"
                className="btn"
                aria-label="One die fewer"
                disabled={dice.count <= 1}
                onClick={() => choose({ ...dice, count: dice.count - 1 })}
              >
                −
              </button>
              <span className="random-count-value" aria-live="polite">
                {dice.count}
              </span>
              <button
                type="button"
                className="btn"
                aria-label="One die more"
                disabled={dice.count >= MAX_DICE}
                onClick={() => choose({ ...dice, count: dice.count + 1 })}
              >
                +
              </button>
            </div>
            <button type="button" className="btn btn-primary random-go" onClick={() => act({ type: 'rollDice', ...dice })}>
              Roll {diceName(dice)}
            </button>
          </div>
          <div className="segmented random-sides" role="group" aria-label="Which die">
            {DIE_SIDES.map((sides) => (
              <button
                key={sides}
                type="button"
                className={sides === dice.sides ? 'is-active' : ''}
                aria-pressed={sides === dice.sides}
                onClick={() => choose({ ...dice, sides })}
              >
                d{sides}
              </button>
            ))}
          </div>
          <h3 className="sheet-subheading">Coin</h3>
          <button type="button" className="btn random-wide" onClick={() => act({ type: 'flipCoin' })}>
            Flip a coin
          </button>
          <h3 className="sheet-subheading">Pick a character at random from</h3>
          <div className="random-picks">
            {picks.map((pick) => (
              <button
                key={pick.from}
                type="button"
                className="btn"
                disabled={!pick.can}
                onClick={() => act({ type: 'pickAtRandom', from: pick.from })}
              >
                {pick.label}
              </button>
            ))}
          </div>
          {!picks[2].can && <p className="random-note">No characters on the board yet.</p>}
        </div>
      )}
    </div>
  )
}

/** How long a result stays up, unless tapped away. */
const SHOW_MS = 6000
// A result older than this when it arrives is from before a reconnect: it is in the log, not news.
const FRESH_MS = 20_000

const isFresh = (result: RandomResult) => Date.now() - result.at < FRESH_MS

/**
 * A new roll, flip or pick, large enough to read across the table, for both players. It lets every
 * tap through to the table (and goes away on any tap), so it never stands in the way of a move.
 */
export function RandomBanner({ state, seat }: Omit<Props, 'dispatch'>) {
  const last = state.lastRandom
  // What is already there when the table opens is old news, and so is anything not newer than it,
  // such as an older result that an undo brings back.
  const [seen, setSeen] = useState({ id: last?.id ?? null, at: last?.at ?? 0 })
  const [shown, setShown] = useState<RandomResult | null>(null)

  if (last && last.id !== seen.id) {
    setSeen({ id: last.id, at: Math.max(seen.at, last.at) })
    if (last.at > seen.at && isFresh(last)) setShown(last)
  }

  // Undone (or replaced): the banner goes with it.
  const visible = shown && last?.id === shown.id ? shown : null

  useEffect(() => {
    if (!visible) return
    const timer = window.setTimeout(() => setShown(null), SHOW_MS)
    // Any tap dismisses it, and still does whatever it was meant to do on the table.
    const onPointerDown = () => setShown(null)
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [visible])

  usePickHighlight(visible, state, seat)

  if (!visible) return null
  const who = visible.seat === seat ? 'You' : state.players[visible.seat].name
  return (
    <div className={`random-banner is-${visible.kind}`} role="status" aria-live="polite">
      <div className="random-banner-who">
        {who} {visible.kind === 'dice' ? `rolled ${visible.dice!.rolls.length}d${visible.dice!.sides}` : visible.kind === 'coin' ? 'flipped a coin' : 'picked at random'}
      </div>
      {visible.kind === 'dice' && visible.dice && <DiceResult dice={visible.dice} />}
      {visible.kind === 'coin' && <div className="random-coin">{visible.coin === 'heads' ? 'Heads' : 'Tails'}</div>}
      {visible.kind === 'pick' && <PickResult result={visible} state={state} seat={seat} />}
    </div>
  )
}

function DiceResult({ dice }: { dice: NonNullable<RandomResult['dice']> }) {
  return (
    <div className="random-dice">
      {dice.rolls.map((roll, i) => (
        <span key={i} className="random-die">
          {roll}
        </span>
      ))}
      {dice.rolls.length > 1 && <span className="random-total">= {dice.total}</span>}
    </div>
  )
}

function PickResult({ result, state, seat }: { result: RandomResult; state: GameState; seat: Seat }) {
  const card = result.cardId ? state.cards[result.cardId] : undefined
  const def = card && !card.hidden ? state.defs[card.defId] : undefined
  const zone = result.cardId ? findZone(state, result.cardId) : null
  if (!def || !zone) {
    // The card has gone since (deleted, or out of sight): the log's own words still say who it was.
    return <div className="random-pick-name is-small">{result.text.replace(/^picked at random: /, '')}</div>
  }
  const owner = zoneOwner(zone)
  const where = owner === null ? zoneName(state, zone) : `${owner === seat ? 'My' : `${state.players[owner].name}'s`} ${zoneName(state, zone)}`
  return (
    <>
      <div className="random-pick-name">{def.name}</div>
      <div className="random-pick-where">{where}</div>
    </>
  )
}

/**
 * Rings the picked card on the board while the banner is up. The card buttons carry no id, so it is
 * found by its label (name, role, HP, energy) among that side's board rows.
 */
function usePickHighlight(result: RandomResult | null, state: GameState, seat: Seat) {
  const cardId = result?.kind === 'pick' ? result.cardId : undefined
  const card = cardId ? state.cards[cardId] : undefined
  const def = card && !card.hidden ? state.defs[card.defId] : undefined
  const zone = cardId ? findZone(state, cardId) : null
  const label = card && def ? `${def.name}, ${def.role}, ${card.hp} HP, ${card.energy} energy` : null
  const mine = zone !== null && zoneOwner(zone) === seat
  const onRow = zone !== null && isRowZone(zone)

  useEffect(() => {
    if (!label || !onRow) return
    const side = mine ? '.zone-row:not(.zone-theirs)' : '.zone-row.zone-theirs'
    const found = [...document.querySelectorAll<HTMLElement>(`${side} .card-slot`)].filter(
      (el) => el.getAttribute('aria-label') === label,
    )
    // Two identical copies on one side can't be told apart: ring neither rather than the wrong one.
    if (found.length !== 1) return
    found[0].dataset.picked = ''
    return () => {
      delete found[0].dataset.picked
    }
  }, [label, mine, onRow])
}
