import { useEffect } from 'react'
import { TABLE_RULE_INFO, TABLE_RULES, type Action, type GameState } from '../../shared/game.ts'

interface Props {
  state: GameState
  dispatch: (action: Action) => void
  onClose: () => void
}

/** The table's rules, one switch each. Drawn from the model's list, so a new rule shows up here by itself. */
export function RulesSheet({ state, dispatch, onClose }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet sheet-small" role="dialog" aria-label="Table rules" onClick={(event) => event.stopPropagation()}>
        <header className="sheet-header">
          <h2 className="sheet-name">Table rules</h2>
          <button type="button" className="btn btn-ghost" autoFocus onClick={onClose}>
            Close
          </button>
        </header>
        <div className="sheet-body">
          <p>These apply to both players, straight away.</p>
          <div className="choice-list">
            {TABLE_RULES.map((rule) => {
              const on = state.rules[rule]
              return (
                <button
                  key={rule}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  className="choice rule-switch"
                  onClick={() => dispatch({ type: 'setRule', rule, on: !on })}
                >
                  <span className="rule-switch-head">
                    <strong>{TABLE_RULE_INFO[rule].name}</strong>
                    <span className={`rule-state${on ? ' is-on' : ''}`} aria-hidden="true">
                      {on ? 'On' : 'Off'}
                    </span>
                  </span>
                  <span>{TABLE_RULE_INFO[rule].description}</span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
