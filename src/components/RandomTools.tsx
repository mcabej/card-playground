import { useEffect, useId, useRef, useState } from 'react'
import {
  DIE_SIDES,
  findZone,
  isSecretFrom,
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
import { dismissBanner, followBanner, quickRollAllowed, startBanner } from '../game/randomSeen.ts'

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
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  // When the quick button last rolled, on a clock that only counts up, for the double-tap guard.
  const lastRoll = useRef<number | null>(null)
  const panelId = useId()
  const them = state.players[otherSeat(seat)].name

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // Into the panel when it opens, on its main button, so a keyboard or screen reader lands there.
  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>('.random-go')?.focus()
  }, [open])

  const choose = (choice: DiceChoice) => {
    setDice(choice)
    saveDice(choice)
  }
  // Every action here closes the panel, so the result banner has the table to itself. Focus goes
  // back to the trigger first, so it isn't lost when the button tapped disappears.
  const act = (action: Action) => {
    trigger.current?.focus()
    setOpen(false)
    dispatch(action)
  }
  const quickRoll = () => {
    // A double tap rolls once.
    const now = performance.now()
    if (!quickRollAllowed(lastRoll.current, now)) return
    lastRoll.current = now
    setOpen(false)
    dispatch({ type: 'rollDice', ...dice })
  }
  const picks: { from: PickFrom; label: string; can: boolean }[] = [
    { from: seat, label: 'My board', can: hasBoardCards(state, seat) },
    { from: otherSeat(seat), label: `${them}'s`, can: hasBoardCards(state, otherSeat(seat)) },
    { from: 'both', label: 'Both', can: hasBoardCards(state, seat) || hasBoardCards(state, otherSeat(seat)) },
  ]

  return (
    <div
      ref={root}
      className="random-control"
      onBlur={(event) => {
        // Tabbing out of the panel closes it, as a tap outside does.
        if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <div className="random-split">
        <button
          type="button"
          className="btn random-roll"
          title={`Roll ${diceName(dice)}`}
          aria-label={`Roll ${diceName(dice)}`}
          onClick={quickRoll}
        >
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <rect x="2" y="2" width="14" height="14" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <circle cx="6" cy="6" r="1.4" fill="currentColor" />
            <circle cx="9" cy="9" r="1.4" fill="currentColor" />
            <circle cx="12" cy="12" r="1.4" fill="currentColor" />
          </svg>
          <span className="topbar-label">Roll</span> {diceName(dice)}
        </button>
        <button
          ref={trigger}
          type="button"
          className="btn random-more"
          title="More dice, coin flip and random pick"
          aria-label="More random tools"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen((open) => !open)}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {open && (
        <div ref={panel} id={panelId} className="random-panel" role="group" aria-label="Dice, coin and random pick">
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

interface BannerProps {
  state: GameState
  seat: Seat
  /**
   * False while the room's connection is down. The first state after it comes back is old news, so a
   * reconnect never replays the last result. Practice mode is always connected.
   */
  connected: boolean
}

/**
 * A new roll, flip or pick, large enough to read across the table, for both players. It lets every
 * tap through to the table (and goes away on any tap), so it never stands in the way of a move.
 */
export function RandomBanner({ state, seat, connected }: BannerProps) {
  const [banner, setBanner] = useState(startBanner)

  // Undone, replaced or disconnected: the banner goes for good, so it can't come back with a fresh timer.
  const next = followBanner(banner, state, connected)
  if (next !== banner) setBanner(next)

  const visible = next.shown
  if (!visible) return null
  // Keyed by the result, so each new one gets its own timer and entrance.
  return <ResultBanner key={visible.id} result={visible} state={state} seat={seat} onDone={() => setBanner(dismissBanner)} />
}

function ResultBanner({ result, state, seat, onDone }: { result: RandomResult; state: GameState; seat: Seat; onDone: () => void }) {
  const done = useRef(onDone)
  useEffect(() => {
    done.current = onDone
  })

  useEffect(() => {
    const timer = window.setTimeout(() => done.current(), SHOW_MS)
    // Any tap dismisses it, and still does whatever it was meant to do on the table. Not one on the
    // quick roll button: that brings a new result, and the ignored half of a double tap must not hide this one.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.random-roll')) return
      done.current()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [])

  const who = result.seat === seat ? 'You' : state.players[result.seat].name
  return (
    <div className={`random-banner is-${result.kind}`} role="status" aria-live="polite">
      <div className="random-banner-who">
        {who} {result.kind === 'dice' ? `rolled ${result.dice!.rolls.length}d${result.dice!.sides}` : result.kind === 'coin' ? 'flipped a coin' : 'picked at random'}
      </div>
      {result.kind === 'dice' && result.dice && <DiceResult dice={result.dice} />}
      {result.kind === 'coin' && <div className="random-coin">{result.coin === 'heads' ? 'Heads' : 'Tails'}</div>}
      {result.kind === 'pick' && <PickResult result={result} state={state} seat={seat} />}
      <PickRing result={result} state={state} seat={seat} />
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
 * Rings the picked card while the banner is up. A style rule picks the card out by its id, so the
 * ring follows the card wherever it is drawn (moved, dragged, in a hand) and needs no search of the
 * page. A card face down for this player is never ringed; one not on screen matches nothing.
 */
function PickRing({ result, state, seat }: { result: RandomResult; state: GameState; seat: Seat }) {
  const card = result.kind === 'pick' && result.cardId ? state.cards[result.cardId] : undefined
  const zone = card ? findZone(state, card.id) : null
  // Practice's Show hidden cards draws secret cards face up; they still stay unringed.
  if (!card || !zone || card.hidden || isSecretFrom(state, zone, seat)) return null
  const target = `.card[data-card-id="${CSS.escape(card.id)}"]`
  return (
    <style>{`
      ${target} { outline: 3px solid var(--accent); outline-offset: 3px; animation: random-ring 0.9s ease-in-out 3 alternate; }
      @media (prefers-reduced-motion: reduce) { ${target} { animation: none; } }
    `}</style>
  )
}
