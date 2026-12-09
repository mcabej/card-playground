import { TABLE_RULE_INFO, type Action, type TableRule } from '../../shared/game.ts'

interface Props {
  rule: TableRule
  on: boolean
  dispatch: (action: Action) => void
}

export function RuleToggle({ rule, on, dispatch }: Props) {
  const { name, description } = TABLE_RULE_INFO[rule]
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={name}
      aria-description={description}
      className="choice rule-switch"
      onClick={() => dispatch({ type: 'setRule', rule, on: !on })}
    >
      <span className="rule-switch-head">
        <strong>{name}</strong>
        <span className={`rule-state${on ? ' is-on' : ''}`} aria-hidden="true">
          {on ? 'On' : 'Off'}
        </span>
      </span>
      <span>{description}</span>
    </button>
  )
}
