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
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { LayoutSheet } from './LayoutSheet.tsx'
import { MarkersSheet } from './MarkersSheet.tsx'
import { LogDispatchContext, useLogNotes } from './logDispatch.ts'
import { RandomBanner, RandomControl } from './RandomTools.tsx'
import { ResultsSheet } from './ResultsSheet.tsx'
import { RulesSheet } from './RulesSheet.tsx'
import { ScenariosSheet } from './ScenariosSheet.tsx'
import { SettingsSheet } from './SettingsSheet.tsx'
import { TableStrip } from './TableStrip.tsx'
import { TrackersSheet } from './TrackersSheet.tsx'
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
  const [newGameOpen, setNewGameOpen] = useState(false)
  const [cardsOpen, setCardsOpen] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [trackersOpen, setTrackersOpen] = useState(false)
  const [markersOpen, setMarkersOpen] = useState(false)
  const [scenariosOpen, setScenariosOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [resultsOpen, setResultsOpen] = useState(false)
  const [layoutOpen, setLayoutOpen] = useState(false)
  // Undo minds the taps first. With taps or a move of this player's waiting there is something to
  // undo even when the room has nothing of this player's yet; with an undo on its way, nothing.
  const undoMine = tapControl.undo
  const canUndoMine = taps.canUndo
  // Not a sheet: it sits beside the table, which stays in use while it is open.
  const [aiOpen, setAiOpen] = useState(false)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const lastDragEnd = useRef(0)
  // The AI panel is not modal. Keep its opener separately from the sheets' focus.
  const aiOpener = useRef<HTMLElement | null>(null)
  const sheetFocus = useSheetFocus()
  // Ctrl+Z belongs to text editing in the menu sheets. The card detail still supports Undo for HP and markers.
  const formOpen = cardsOpen || newGameOpen || rulesOpen || settingsOpen || trackersOpen || markersOpen ||
    scenariosOpen || resultsOpen || layoutOpen || editor !== null || !!menuSheet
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
  const closeCards = useCallback(() => setCardsOpen(false), [])
  const closeRules = useCallback(() => setRulesOpen(false), [])
  const closeTrackers = useCallback(() => setTrackersOpen(false), [])
  const closeMarkers = useCallback(() => setMarkersOpen(false), [])
  const closeScenarios = useCallback(() => setScenariosOpen(false), [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  const closeLayout = useCallback(() => setLayoutOpen(false), [])
  const closeResults = useCallback(() => setResultsOpen(false), [])
  const closeNewGame = useCallback(() => setNewGameOpen(false), [])
  const closeAi = useCallback(() => {
    setAiOpen(false)
    aiOpener.current?.focus()
  }, [])
  const openAi = () => {
    aiOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setAiOpen(true)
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
        <div className={`board is-${screen}${aiOpen ? ' has-ai' : ''}`} ref={sheetFocus.board} inert={sheetOpen}>
          <header className="topbar">
            <div className="topbar-start">
              <h1 className="title">
                <button type="button" className="title-button" onClick={() => navigate('/')}>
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
            </div>
            <div className="topbar-actions">
              {toolbar}
              <RandomControl state={state} seat={seat} dispatch={dispatch} />
              <button
                type="button"
                className="btn"
                title="Undo my last move"
                aria-label="Undo my last move"
                disabled={!canUndoMine}
                onClick={undoMine}
              >
                Undo
              </button>
              <TableMenu
                items={[
                  { label: 'Cards', onSelect: () => setCardsOpen(true) },
                  { label: 'Table rules', onSelect: () => setRulesOpen(true) },
                  { label: 'Settings', onSelect: () => setSettingsOpen(true) },
                  { label: 'Trackers & turns', onSelect: () => setTrackersOpen(true) },
                  { label: 'Markers', onSelect: () => setMarkersOpen(true) },
                  { label: 'Scenarios', onSelect: () => setScenariosOpen(true) },
                  { label: 'Results', onSelect: () => setResultsOpen(true) },
                  { label: 'Layout', onSelect: () => setLayoutOpen(true) },
                  { label: 'New game', onSelect: () => setNewGameOpen(true) },
                  { label: 'AI helper', onSelect: openAi },
                  ...menuItems.map((item) => item.checked !== undefined ? item : {
                    ...item,
                    onSelect: () => {
                      tapControl.beforeAction()
                      item.onSelect()
                    },
                  }),
                ]}
              />
            </div>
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
            ai={ai}
            state={state}
            seat={seat}
            canUndoRoomMove={taps.canUndoRoomMove && !scenarios.busy}
            open={aiOpen}
            onClose={closeAi}
          />
          <RandomBanner state={state} seat={seat} connected={fullGame.ai?.connected ?? true} />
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
              hidden={editor !== null || markersOpen}
              onEdit={editCard}
              onManageMarkers={() => setMarkersOpen(true)}
              onClose={closeSheet}
            />
          )}
          {cardsOpen && <CharacterList state={state} dispatch={dispatch} hidden={editor !== null} onOpenEditor={setEditor} onClose={closeCards} />}
          {editor && <CharacterEditor editor={editor} state={state} dispatch={dispatch} onClose={() => setEditor(null)} />}
          {rulesOpen && <RulesSheet state={state} dispatch={dispatch} onClose={closeRules} />}
          {settingsOpen && <SettingsSheet state={state} dispatch={dispatch} onClose={closeSettings} />}
          {trackersOpen && <TrackersSheet state={state} seat={seat} dispatch={dispatch} onClose={closeTrackers} />}
          {markersOpen && <MarkersSheet state={state} dispatch={dispatch} onClose={closeMarkers} />}
          {scenariosOpen && <ScenariosSheet scenarios={scenarios} outcomeOf={fullGame.outcomeOf} state={state} seat={seat} onClose={closeScenarios} />}
          {resultsOpen && <ResultsSheet state={state} seat={seat} dispatch={dispatch} outcomeOf={fullGame.outcomeOf} onClose={closeResults} />}
          {layoutOpen && <LayoutSheet state={state} dispatch={dispatch} outcomeOf={fullGame.outcomeOf} onClose={closeLayout} />}
          {newGameOpen && (
            <NewGameSheet
              slotsPerRow={state.slotsPerRow}
              boardLimit={state.boardLimit}
              screenSync={state.screenSync}
              onPick={(mode, slotsPerRow, boardLimit, screenSync) => {
                dispatch({ type: 'newGame', mode, slotsPerRow, boardLimit, screenSync })
                closeNewGame()
              }}
              onClose={closeNewGame}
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
