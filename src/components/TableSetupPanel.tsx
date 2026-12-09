import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { TABLE_RULES, type GameState, type Seat } from '../../shared/game.ts'
import type { GameApi } from '../game/useLocalGame.ts'
import { BoardSettings } from './BoardSettings.tsx'
import { MarkerSettings } from './MarkersSheet.tsx'
import { RuleToggle } from './RuleToggle.tsx'
import { SettingControl } from './SettingControl.tsx'
import { TurnTrackerSettings } from './TurnTrackerSettings.tsx'

const SECTIONS = [
  { id: 'board', label: 'Board' },
  { id: 'rules', label: 'Rules' },
  { id: 'turns', label: 'Turns & trackers' },
  { id: 'markers', label: 'Markers' },
] as const

const OTHER_RULES = TABLE_RULES.filter((rule) => rule !== 'boardLimit' && rule !== 'turnOrder')

interface Props {
  id: string
  state: GameState
  seat: Seat
  dispatch: GameApi['dispatch']
  outcomeOf: GameApi['outcomeOf']
  onClose: () => void
}

export function TableSetupPanel({ id, state, seat, dispatch, outcomeOf, onClose }: Props) {
  const [section, setSection] = useState<(typeof SECTIONS)[number]['id']>('board')
  const activeTab = useRef<HTMLButtonElement>(null)
  const headingId = `${id}-heading`
  const contentId = `${id}-content`
  const tabId = (tab: typeof section) => `${id}-${tab}`

  useLayoutEffect(() => {
    activeTab.current?.focus({ preventScroll: true })
  }, [])

  const moveTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const current = SECTIONS.findIndex((entry) => entry.id === section)
    const count = SECTIONS.length
    let next: number
    switch (event.key) {
      case 'ArrowLeft':
        next = (current + count - 1) % count
        break
      case 'ArrowRight':
        next = (current + 1) % count
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = count - 1
        break
      default:
        return
    }
    const tab = SECTIONS[next]
    event.preventDefault()
    setSection(tab.id)
    event.currentTarget.querySelector<HTMLButtonElement>(`[id="${tabId(tab.id)}"]`)?.focus()
  }

  return (
    <aside
      id={id}
      className="setup-panel"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <header className="sheet-header">
        <h2 className="sheet-name" id={headingId}>Table setup</h2>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
      </header>
      <div className="segmented setup-tabs" role="tablist" aria-label="Setup sections" onKeyDown={moveTab}>
        {SECTIONS.map((tab) => (
          <button
            key={tab.id}
            id={tabId(tab.id)}
            ref={tab.id === section ? activeTab : undefined}
            type="button"
            role="tab"
            className={tab.id === section ? 'is-active' : ''}
            aria-selected={tab.id === section}
            aria-controls={contentId}
            tabIndex={tab.id === section ? 0 : -1}
            onClick={() => setSection(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div key={section} id={contentId} className="sheet-body setup-content" role="tabpanel" aria-labelledby={tabId(section)}>
        {section === 'board' && <BoardSettings state={state} dispatch={dispatch} outcomeOf={outcomeOf} />}
        {section === 'rules' && (
          <>
            <div className="choice-list">
              {OTHER_RULES.map((rule) => <RuleToggle key={rule} rule={rule} on={state.rules[rule]} dispatch={dispatch} />)}
            </div>
            <SettingControl setting="teamSize" state={state} dispatch={dispatch} />
            <SettingControl setting="startEnergy" state={state} dispatch={dispatch} />
          </>
        )}
        {section === 'turns' && <TurnTrackerSettings state={state} seat={seat} dispatch={dispatch} />}
        {section === 'markers' && <MarkerSettings state={state} dispatch={dispatch} />}
      </div>
    </aside>
  )
}
