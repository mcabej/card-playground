import type { SessionConfigSnapshot } from '../../../shared/archive.ts'
import {
  DEFAULT_BOARD_LIMIT, DEFAULT_ROW_COUNT, DEFAULT_RULES, DEFAULT_SLOTS_PER_ROW, DEFAULT_ZONE_NAMES,
  DRAFT_MODE_INFO, GAME_SETTINGS, GAME_SETTING_INFO, PILE_KINDS, SCREEN_SYNC_INFO, SEAT_PILE_KINDS, TABLE_RULES, TABLE_RULE_INFO, ZONE_KINDS,
} from '../../../shared/game.ts'
import { Empty } from './AdminUi.tsx'

const DEFAULT_SETTINGS: SessionConfigSnapshot['settings'] = {
  slotsPerRow: DEFAULT_SLOTS_PER_ROW, boardLimit: DEFAULT_BOARD_LIMIT, teamSize: null,
  rowCount: DEFAULT_ROW_COUNT, startEnergy: 0, turnEnergy: 0,
}

export function AdminSetup({ config }: { config: SessionConfigSnapshot }) {
  const renamedZones = ZONE_KINDS.filter((zone) => config.zoneNames[zone] !== DEFAULT_ZONE_NAMES[zone])
  const activePiles = PILE_KINDS.filter((pile) => config.piles[pile].on)
  return (
    <div className="admin-stack">
      <div className="admin-setup-grid">
        <section className="admin-card">
          <h3>Table settings</h3>
          <dl className="admin-facts">
            <div><dt>Draft mode</dt><dd>{DRAFT_MODE_INFO[config.mode].name}</dd></div>
            <div><dt>Screen sync</dt><dd>{SCREEN_SYNC_INFO[config.screenSync].name}</dd></div>
            {GAME_SETTINGS.map((setting) => (
              <div key={setting}>
                <dt>{GAME_SETTING_INFO[setting].name}</dt>
                <dd className={config.settings[setting] !== DEFAULT_SETTINGS[setting] ? 'admin-changed' : undefined}>
                  {config.settings[setting] ?? 'Matches the board limit'}
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="admin-card">
          <h3>Rules</h3>
          <dl className="admin-facts">
            {TABLE_RULES.map((rule) => (
              <div key={rule}>
                <dt>{TABLE_RULE_INFO[rule].name}</dt>
                <dd className={config.rules[rule] !== DEFAULT_RULES[rule] ? 'admin-changed' : undefined}>
                  {config.rules[rule] ? 'On' : 'Off'}{config.rules[rule] !== DEFAULT_RULES[rule] ? ' · Changed' : ''}
                </dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="admin-card">
          <h3>Zones and extra piles</h3>
          {renamedZones.length ? <dl className="admin-facts">
            {renamedZones.map((zone) => <div key={zone}><dt>{DEFAULT_ZONE_NAMES[zone]}</dt><dd>{config.zoneNames[zone]}</dd></div>)}
          </dl> : <p className="admin-muted">Default zone names</p>}
          {activePiles.length ? <dl className="admin-facts">
            {activePiles.map((pile) => (
              <div key={pile}>
                <dt>{config.zoneNames[pile]}</dt>
                <dd>{SEAT_PILE_KINDS.some((kind) => kind === pile) ? 'Per player' : 'Shared'} · {config.piles[pile].secret ? 'Secret' : 'Open'}</dd>
              </div>
            ))}
          </dl> : <p className="admin-muted">No active extra piles</p>}
        </section>
        <section className="admin-card">
          <h3>Markers and trackers</h3>
          {config.markerTypes.length || config.trackers.length ? <dl className="admin-facts">
            {config.markerTypes.map((marker) => (
              <div key={marker.id}><dt>{marker.name}</dt><dd>{marker.kind === 'counter' ? 'Counter' : 'Tag'}</dd></div>
            ))}
            {config.trackers.map((tracker) => (
              <div key={tracker.id}><dt>{tracker.name}</dt><dd>{tracker.scope === 'shared' ? 'Shared' : 'Per player'} tracker · Starts at {tracker.start}</dd></div>
            ))}
          </dl> : <p className="admin-muted">No custom markers or trackers</p>}
        </section>
      </div>
      <section className="admin-stack" aria-label="Character roster">
        <h3>Character roster <span className="admin-muted">({config.characters.length})</span></h3>
        {config.characters.length ? (
          <div className="admin-roster">
            {config.characters.map((character) => (
              <article className="admin-card" key={character.id}>
                <h4>{character.name}</h4>
                <p className="admin-muted">{character.role} · {character.hp} HP</p>
                {character.trait && <p className="admin-prewrap">{character.trait}</p>}
                {character.abilities.length > 0 && <ul className="admin-abilities">
                  {character.abilities.map((ability, index) => (
                    <li key={index}>
                      <div className="admin-inline"><strong>{ability.name}</strong><span className="admin-badge admin-energy">{ability.cost} energy</span></div>
                      <p className="admin-prewrap">{ability.text}</p>
                    </li>
                  ))}
                </ul>}
              </article>
            ))}
          </div>
        ) : <Empty>No characters saved in this setup.</Empty>}
      </section>
    </div>
  )
}
