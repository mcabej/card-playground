import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BOARD_LIMIT_CHOICES,
  canMoveCard,
  DRAFT_MODE_INFO,
  DRAFT_MODES,
  findZone,
  otherSeat,
  SCREEN_SYNC_INFO,
  SCREEN_SYNCS,
  SLOT_CHOICES,
  viewFor,
  type Action,
  type CharacterDef,
  type DraftMode,
  type Screen,
  type ScreenSync,
  type Seat,
  type ZoneId,
} from '../../shared/game.ts'
import { parseDropId } from '../game/dropIds.ts'
import { navigate } from '../game/router.ts'
import { SeatContext } from '../game/seatContext.ts'
import { aiAfterTaps, scenariosAfterTaps, usePendingTaps } from '../game/usePendingTaps.ts'
import type { GameApi } from '../game/useLocalGame.ts'
import { AiPanel } from './AiPanel.tsx'
import { BattleScreen } from './BattleScreen.tsx'
import { CardSheet } from './CardSheet.tsx'
import { CharacterCard } from './CharacterCard.tsx'
import { CharacterEditor, CharacterList, type EditorState } from './CharacterList.tsx'
import { DraftScreen } from './DraftScreen.tsx'
import { MarkersSheet } from './MarkersSheet.tsx'
import { LogDispatchContext, useLogNotes } from './logDispatch.ts'
import { RandomBanner, RandomControl } from './RandomTools.tsx'
import { ResultsSheet } from './ResultsSheet.tsx'
import { ScenariosSheet, SAVE_LOAD_TITLE } from './ScenariosSheet.tsx'
import { TableSetupPanel } from './TableSetupPanel.tsx'
import { TableStrip } from './TableStrip.tsx'
import { TableMenu, type MenuItem } from './TableMenu.tsx'
import { useSheetFocus } from './useSheetFocus.ts'

interface Props {
  game: GameApi
  seat: Seat
  /** Extra controls for the top bar, e.g. the seat switcher. */
  toolbar?: ReactNode
  /** Extra entries for the table menu, after the usual ones. */
  menuItems?: MenuItem[]
  /** A sheet opened by an extra menu action, with the board's usual modal focus handling. */
  menuSheet?: ReactNode
  /**
   * Practice only: show the whole table instead of this seat's view. A room never sets it, and
   * could not show anything more if it did: its state is already only this player's view.
   */
  showHidden?: boolean
}

type TableSheet = 'cards' | 'markers' | 'scenarios' | 'results' | 'newGame'
type SidePanel = 'ai' | 'setup'

const SCREEN_NAMES: Record<Screen, string> = { draft: 'Draft', battle: 'Battle' }

/** The table: a top bar, then the draft or the battle screen, whichever this player is on. */
export function Board({ game: fullGame, seat, toolbar, menuItems = [], menuSheet, showHidden = false }: Props) {
  // A room already sends only this player's view; a local game has everything, so hide it here too.
  const state = useMemo(
    () => (showHidden ? fullGame.state : viewFor(fullGame.state, seat)),
    [fullGame.state, seat, showHidden],
  )
  // Tracker and marker taps not sent yet, or not answered by the room yet.
  const taps = usePendingTaps(state, fullGame)
  const { control: tapControl } = taps
  const sendAction = fullGame.dispatch
  // Every action from this board goes through here, so waiting taps always reach the room before it.
  const dispatch = useCallback(
    (action: Action) => {
      tapControl.beforeAction()
      const id = sendAction(action)
      tapControl.afterAction(id)
      return id
    },
    [sendAction, tapControl],
  )
  const game = useMemo(() => ({ ...fullGame, state, dispatch }), [fullGame, state, dispatch])
  // The helper and the scenario requests reach the room by their own paths: waiting taps go first there too.
  const { ai: fullAi, scenarios: fullScenarios } = fullGame
  const ai = useMemo(() => aiAfterTaps(fullAi, tapControl), [fullAi, tapControl])
  const scenarios = useMemo(() => scenariosAfterTaps(fullScenarios, tapControl), [fullScenarios, tapControl])
  // Held here, above the screen switch, so a note being typed or sent survives it.
  const notes = useLogNotes(seat, dispatch, fullGame.outcomeOf)
  const opponent = otherSeat(seat)
  const [selected, setSelected] = useState<string | null>(null)
  const [dragging, setDragging] = useState<{ cardId: string; from: ZoneId } | null>(null)
  const [tableSheet, setTableSheet] = useState<TableSheet | null>(null)
  // Undo minds the taps first. With taps or a move of this player's waiting there is something to
  // undo even when the room has nothing of this player's yet; with an undo on its way, nothing.
  const undoMine = tapControl.undo
  const canUndoMine = taps.canUndo
  const [sidePanel, setSidePanel] = useState<SidePanel | null>(null)
  const setupOpen = sidePanel === 'setup'
  const aiOpen = sidePanel === 'ai'
  const aiPanelId = useId()
  const [editor, setEditor] = useState<EditorState | null>(null)
  const lastDragEnd = useRef(0)
  // The side panels leave the board usable, so their focus is separate from modal sheets.
  const aiLauncher = useRef<HTMLButtonElement>(null)
  // Set on closing the helper: the launcher gets the focus back once the window is gone (on a phone, once it shows again).
  const focusLauncher = useRef(false)
  const setupOpener = useRef<HTMLButtonElement>(null)
  const setupId = useId()
  const sheetFocus = useSheetFocus()
  // Ctrl+Z belongs to text editing in the menu sheets. The card detail still supports Undo for HP and markers.
  const formOpen = tableSheet !== null || editor !== null || !!menuSheet
  const sheetOpen = formOpen || selected !== null

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'z' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (formOpen || target?.closest('input, textarea, select') || target?.isContentEditable) return
      event.preventDefault()
      // Holding the keys must undo one move, not several. Mid-drag, the card in hand could vanish.
      if (event.repeat || dragging !== null) return
      if (canUndoMine) undoMine()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [formOpen, canUndoMine, undoMine, dragging])

  // Mouse: drag after moving 6px. Touch: press and hold briefly, so a quick tap opens the card
  // and a swipe still scrolls a full row.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
  )

  const finishDrag = () => {
    setDragging(null)
    lastDragEnd.current = Date.now()
  }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    finishDrag()
    // The card can turn face down or go away mid-drag (an undo by either player), or a rule can change
    // so it may no longer be moved (the other player turns one back on): drop nothing then.
    const card = state.cards[String(active.id)]
    if (!over || !dragging || !card || card.hidden || dragging.cardId !== card.id || findZone(state, card.id) !== dragging.from || !canMoveCard(state, card.id, seat)) return
    const { zone, slot } = parseDropId(String(over.id))
    dispatch({ type: 'move', cardId: card.id, from: dragging.from, to: zone, slot })
  }

  const select = useCallback((cardId: string) => {
    // Ignore the click some browsers fire at the end of a drag.
    if (Date.now() - lastDragEnd.current > 250) setSelected(cardId)
  }, [])
  const closeSheet = useCallback(() => setSelected(null), [])
  const closeTableSheet = useCallback(() => setTableSheet(null), [])
  const closeAi = useCallback(() => {
    focusLauncher.current = true
    setSidePanel(null)
  }, [])
  const openAi = () => setSidePanel('ai')
  useEffect(() => {
    if (sidePanel === 'ai' || !focusLauncher.current) return
    focusLauncher.current = false
    aiLauncher.current?.focus()
  }, [sidePanel])
  const closeSetup = () => {
    setSidePanel(null)
    setupOpener.current?.focus()
  }
  const editCard = useCallback((def: CharacterDef) => setEditor({ kind: 'edit', defId: def.id, original: def }), [])
  // Someone deleted the character being edited: there is nothing left to save it to.
  if (editor?.kind === 'edit' && !state.defs[editor.defId]) setEditor(null)
  // The open card can turn face down, e.g. when the other player drafts it, or be deleted. Close it
  // for good, so it doesn't pop open again if the card (or a new one with its id) comes into view.
  if (selected && (!state.cards[selected] || state.cards[selected].hidden)) setSelected(null)

  const screen = state.players[seat].screen
  const cardInHand = dragging ? state.cards[dragging.cardId] : null
  const draggedCard = dragging && cardInHand && !cardInHand.hidden &&
    findZone(state, dragging.cardId) === dragging.from && canMoveCard(state, dragging.cardId, seat) ? cardInHand : null
  // Remove the overlay and refuse the drop if the room moves the card while it is in hand. Clearing
  // the drag also prevents it coming back if the room later undoes that change before the release.
  if (dragging && !draggedCard) setDragging(null)
  const dragFrom = draggedCard ? dragging?.from ?? null : null
  const together = state.screenSync === 'together'

  return (
    <SeatContext.Provider value={seat}>
      {/* The game log's note box sends through this. */}
      <LogDispatchContext.Provider value={notes}>
      <DndContext
        sensors={sensors}
        // Drop onto whatever is under the finger, so a taken slot never redirects the card next door.
        collisionDetection={pointerWithin}
        onDragStart={({ active }) => {
          const cardId = String(active.id)
          const from = findZone(state, cardId)
          if (from) setDragging({ cardId, from })
        }}
        cancelDrop={() => !draggedCard}
        onDragEnd={onDragEnd}
        onDragCancel={finishDrag}
      >
        <div className={`board is-${screen}${setupOpen ? ' has-setup' : ''}`} ref={sheetFocus.board} inert={sheetOpen}>
          <header className="topbar">
            <h1 className="title">
              <button type="button" className="title-button" aria-label="Playground home" onClick={() => navigate('/')}>
                Playground
              </button>
            </h1>
            <div
              className="segmented screen-switch"
              role="group"
              aria-label={together ? 'Screen for both players' : 'My screen'}
              title={together ? 'Switches the screen for both players' : 'Switches only your own screen'}
            >
              {(['draft', 'battle'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  className={option === screen ? 'is-active' : ''}
                  aria-pressed={option === screen}
                  onClick={() => dispatch({ type: 'setScreen', screen: option })}
                >
                  {SCREEN_NAMES[option]}
                </button>
              ))}
            </div>
            <div className="topbar-tools" role="group" aria-label="Quick actions">
              <button
                type="button"
                className="btn topbar-undo"
                title="Undo my last move (Ctrl+Z)"
                aria-label="Undo my last move"
                disabled={!canUndoMine}
                onClick={undoMine}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                  <path
                    d="M5.5 3.5 2.5 6.5l3 3M3 6.5h6.5a4 4 0 0 1 0 8H7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="topbar-label">Undo</span>
              </button>
              <RandomControl state={state} seat={seat} dispatch={dispatch} />
            </div>
            <div className="topbar-nav" role="group" aria-label="Table tools">
              <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setTableSheet('cards')}>
                Cards
              </button>
              <button
                ref={setupOpener}
                type="button"
                className="btn"
                aria-expanded={setupOpen}
                aria-controls={setupOpen ? setupId : undefined}
                onClick={setupOpen ? closeSetup : () => setSidePanel('setup')}
              >
                Table setup
              </button>
              <TableMenu
                label="Game"
                items={[
                  { label: 'New game', description: 'Clear the table and choose a draft mode', onSelect: () => setTableSheet('newGame') },
                  { label: SAVE_LOAD_TITLE, description: 'Keep a snapshot of cards, positions and settings', onSelect: () => setTableSheet('scenarios') },
                  { label: 'Results', description: 'Record a winner and review past games', onSelect: () => setTableSheet('results') },
                  ...menuItems.map((item) => ({
                    ...item,
                    onSelect: () => {
                      tapControl.beforeAction()
                      item.onSelect()
                    },
                  })),
                ]}
              />
            </div>
            {toolbar && <div className="topbar-extra">{toolbar}</div>}
            <TableStrip state={state} seat={seat} dispatch={dispatch} taps={taps} />
          </header>

          {screen === 'draft' ? (
            <DraftScreen game={game} seat={seat} opponent={opponent} showHidden={showHidden} onSelect={select} />
          ) : (
            <BattleScreen
              game={game}
              seat={seat}
              opponent={opponent}
              dragFrom={dragFrom}
              showHidden={showHidden}
              onSelect={select}
            />
          )}
          <AiPanel
            id={aiPanelId}
            ai={ai}
            state={state}
            seat={seat}
            canUndoRoomMove={taps.canUndoRoomMove && !scenarios.busy}
            open={aiOpen}
            onClose={closeAi}
          />
          {setupOpen && (
            <TableSetupPanel id={setupId} state={state} seat={seat} dispatch={dispatch} outcomeOf={fullGame.outcomeOf} onClose={closeSetup} />
          )}
          <RandomBanner state={state} seat={seat} connected={fullGame.ai?.connected ?? true} />
          {/* A chat launcher in the corner, as on a website: it opens the chat window, and closes it again.
              Gone while the setup panel is open, so it never covers the panel. */}
          {!setupOpen && (
            <button
              ref={aiLauncher}
              type="button"
              className={`ai-launcher${ai?.thinking && !aiOpen ? ' is-busy' : ''}`}
              title={aiOpen ? 'Close the AI helper' : 'Ask the AI helper to change cards, rules or the layout'}
              aria-label={aiOpen ? 'Close the AI helper' : undefined}
              aria-controls={aiPanelId}
              aria-expanded={aiOpen}
              onClick={aiOpen ? closeAi : openAi}
            >
              {aiOpen ? (
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                  <path d="M4 4l10 10M14 4 4 14" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              ) : (
                <>
                  <svg width="20" height="20" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M8 1.5 9.4 6.6 14.5 8 9.4 9.4 8 14.5 6.6 9.4 1.5 8 6.6 6.6Z" fill="currentColor" />
                  </svg>
                  <span>{ai?.thinking ? 'AI is working…' : 'AI helper'}</span>
                </>
              )}
            </button>
          )}
        </div>

        <DragOverlay dropAnimation={null}>
          {draggedCard && (
            <CharacterCard def={state.defs[draggedCard.defId]} card={draggedCard} size="md" markerTypes={state.markerTypes} />
          )}
        </DragOverlay>

        <div ref={sheetFocus.dialogs}>
          {menuSheet}
          {/* Hidden while a child sheet is open, so the opener is still there when focus returns. */}
          {selected && (
            <CardSheet
              cardId={selected}
              state={state}
              mySeat={seat}
              dispatch={dispatch}
              taps={taps}
              hidden={editor !== null || tableSheet === 'markers'}
              onEdit={editCard}
              onManageMarkers={() => setTableSheet('markers')}
              onClose={closeSheet}
            />
          )}
          {tableSheet === 'cards' && <CharacterList state={state} dispatch={dispatch} hidden={editor !== null} onOpenEditor={setEditor} onClose={closeTableSheet} />}
          {editor && <CharacterEditor editor={editor} state={state} dispatch={dispatch} onClose={() => setEditor(null)} />}
          {tableSheet === 'markers' && <MarkersSheet state={state} dispatch={dispatch} onClose={closeTableSheet} />}
          {tableSheet === 'scenarios' && <ScenariosSheet scenarios={scenarios} outcomeOf={fullGame.outcomeOf} state={state} seat={seat} onClose={closeTableSheet} />}
          {tableSheet === 'results' && <ResultsSheet state={state} seat={seat} dispatch={dispatch} outcomeOf={fullGame.outcomeOf} onClose={closeTableSheet} />}
          {tableSheet === 'newGame' && (
            <NewGameSheet
              slotsPerRow={state.slotsPerRow}
              boardLimit={state.boardLimit}
              screenSync={state.screenSync}
              onPick={(mode, slotsPerRow, boardLimit, screenSync) => {
                dispatch({ type: 'newGame', mode, slotsPerRow, boardLimit, screenSync })
                closeTableSheet()
              }}
              onClose={closeTableSheet}
            />
          )}
        </div>
      </DndContext>
      </LogDispatchContext.Provider>
    </SeatContext.Provider>
  )
}

interface NewGameSheetProps {
  slotsPerRow: number
  boardLimit: number
  screenSync: ScreenSync
  onPick: (mode: DraftMode, slotsPerRow: number, boardLimit: number, screenSync: ScreenSync) => void
  onClose: () => void
}

function NewGameSheet({ slotsPerRow, boardLimit, screenSync, onPick, onClose }: NewGameSheetProps) {
  const [slots, setSlots] = useState(slotsPerRow)
  const [limit, setLimit] = useState(boardLimit)
  const [sync, setSync] = useState(screenSync)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet sheet-small" role="dialog" aria-label="New game" onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name">New game</h2>
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Cancel
          </button>
        </header>
        <div className="sheet-body">
          <p>This clears the table for both players.</p>
          <NumberChoice label="Characters on the board" options={BOARD_LIMIT_CHOICES} value={limit} onChange={setLimit} />
          <NumberChoice label="Slots per row" options={SLOT_CHOICES} value={slots} onChange={setSlots} />
          <h3 className="sheet-subheading">Moving from the draft to the battle</h3>
          <div className="segmented segmented-wide" role="group" aria-label="Moving from the draft to the battle">
            {SCREEN_SYNCS.map((option) => (
              <button
                key={option}
                type="button"
                className={option === sync ? 'is-active' : ''}
                aria-pressed={option === sync}
                onClick={() => setSync(option)}
              >
                {SCREEN_SYNC_INFO[option].name}
              </button>
            ))}
          </div>
          <p className="sheet-note">{SCREEN_SYNC_INFO[sync].description}</p>
          <h3 className="sheet-subheading">How should the draft work?</h3>
          <div className="choice-list">
            {DRAFT_MODES.map((mode) => (
              <button key={mode} type="button" className="choice" onClick={() => onPick(mode, slots, limit, sync)}>
                <strong>{DRAFT_MODE_INFO[mode].name}</strong>
                <span>{DRAFT_MODE_INFO[mode].description}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

interface NumberChoiceProps {
  label: string
  options: readonly number[]
  value: number
  onChange: (value: number) => void
}

function NumberChoice({ label, options, value, onChange }: NumberChoiceProps) {
  return (
    <>
      <h3 className="sheet-subheading">{label}</h3>
      <div className="segmented segmented-wide" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            className={option === value ? 'is-active' : ''}
            aria-pressed={option === value}
            onClick={() => onChange(option)}
          >
            {option}
          </button>
        ))}
      </div>
    </>
  )
}
