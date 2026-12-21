import { useState } from 'react'
import { CARDS, UNIT_TYPES, UNIT_TYPE_IDS, type CardDef } from '../engine/data'
import { evacPoints, hasArrived, type Action } from '../engine/game'
import type { Game, UnitTypeId } from '../engine/types'
import { MapTools, Weather, type Tool, ask } from '../ui'

interface Props {
  game: Game
  live: boolean
  order: (a: Action) => void
  send: (a: Action) => void
  note: string
  setNote: (s: string) => void
  card: CardDef | null
  setCard: (c: CardDef | null) => void
  tool: Tool | null
  pick: (t: Tool) => void
  label: string
  setLabel: (s: string) => void
  reset: (() => void) | null
  onExit: () => void
}

const TARGET = { none: 'Affects everyone', unit: 'Then click a unit', cell: 'Then click a location', team: 'Choose a team' }

export function PlayMaster(p: Props) {
  const { game } = p
  const [inject, setInject] = useState('')
  const [unitTeam, setUnitTeam] = useState('')
  const [unitType, setUnitType] = useState<UnitTypeId>('tanker')
  const evacs = evacPoints(game)
  const [teamName, setTeamName] = useState('')
  const [joinTurn, setJoinTurn] = useState(0)
  const newest = game.teams[game.teams.length - 1]?.id ?? ''
  const teamId = unitTeam === 'newest' ? newest : game.teams.some((t) => t.id === unitTeam) ? unitTeam : (game.teams[0]?.id ?? '')
  const joinAt = Math.max(game.turn, joinTurn || game.turn + 1)
  const deck = CARDS.filter((c) => c.id !== 'custom' && game.config.cards[c.id] !== false)

  const play = (c: CardDef) => {
    if (c.target === 'none') p.order({ type: 'card', cardId: c.id })
    else p.setCard(p.card?.id === c.id ? null : c)
  }

  return (
    <>
      {p.live && (
        <>
          <section>
            <h3>Curly cards</h3>
            <p className="hint">Deal a card to change the situation. It is logged with the scenario time and your reason.</p>
            <label className="field">
              <span>Why this card? (optional, logged with the next card)</span>
              <input placeholder="e.g. Test how Bravo copes without water" value={p.note} onChange={(e) => p.setNote(e.target.value)} />
            </label>
            <div className="deal">
              {deck.map((c) => (
                <div key={c.id} className={`curly${p.card?.id === c.id ? ' on' : ''}`}>
                  <b>{c.title}</b>
                  <p>{c.text}</p>
                  {c.target === 'team' ? (
                    <div className="chips">
                      {game.teams.map((t) => (
                        <button key={t.id} onClick={() => p.order({ type: 'card', cardId: c.id, teamId: t.id })}>
                          <i className="swatch" style={{ background: t.color }} />
                          {t.name}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button className={p.card?.id === c.id ? 'on' : ''} onClick={() => play(c)}>
                      {p.card?.id === c.id ? 'Cancel' : 'Deal'} <small>{TARGET[c.target]}</small>
                    </button>
                  )}
                </div>
              ))}
            </div>
            {game.config.cards.custom !== false && (
              <form
                className="inline"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!inject.trim()) return
                  p.order({ type: 'card', cardId: 'custom', text: inject })
                  setInject('')
                }}
              >
                <input placeholder="Write your own inject" value={inject} onChange={(e) => setInject(e.target.value)} />
                <button disabled={!inject.trim()}>Deal</button>
              </form>
            )}
          </section>

          <section>
            <h3>Evacuation points</h3>
            <p className="hint">Where rescued residents can be taken. Set them when you deal a Residents trapped card, and add, move or close them here at any time. A point within 3 cells of the fire cannot be used.</p>
            {evacs.length === 0 ? (
              <p className="note">None set. Units carrying residents have nowhere to take them.</p>
            ) : (
              <ul className="teamRoster">
                {evacs.map((e) => (
                  <li key={e.key}>
                    <i className="swatch evac" />
                    <span>
                      <b>{e.name}</b>
                      <small>
                        {e.ref} · {e.open ? 'Open' : 'Too close to the fire'}
                      </small>
                    </span>
                    <button onClick={() => p.order({ type: 'evac', key: e.key, name: null })}>Close</button>
                  </li>
                ))}
              </ul>
            )}
            <div className="addTeam evacAdd">
              <label className="field">
                <span>Name (optional, defaults to the establishment there)</span>
                <input placeholder="e.g. Relief centre" value={p.label} onChange={(e) => p.setLabel(e.target.value)} />
              </label>
              <button className={p.tool?.kind === 'evac' ? 'on' : ''} onClick={() => p.pick({ kind: 'evac' })}>
                Set on map
              </button>
            </div>
          </section>

          <section>
            <h3>Teams</h3>
            <p className="hint">Hold a team back until a later turn, release it early, or bring in a new team part-way through.</p>
            <ul className="teamRoster">
              {game.teams.map((t) => {
                const here = hasArrived(game, t.id)
                return (
                  <li key={t.id}>
                    <i className="swatch" style={{ background: t.color }} />
                    <span>
                      <b>{t.name}</b>
                      <small>
                        {here ? 'On the fireground' : `Joins at turn ${t.arriveTurn}`} · {game.units.filter((u) => u.teamId === t.id).length} units
                      </small>
                    </span>
                    {here ? (
                      <button onClick={() => p.order({ type: 'teamArrive', teamId: t.id, turn: game.turn + 1 })}>Hold a turn</button>
                    ) : (
                      <>
                        <input type="number" min={game.turn + 1} value={t.arriveTurn} aria-label={`Turn ${t.name} joins`} onChange={(e) => p.order({ type: 'teamArrive', teamId: t.id, turn: Math.max(game.turn + 1, Number(e.target.value) || game.turn + 1) })} />
                        <button className="primary" onClick={() => p.order({ type: 'teamArrive', teamId: t.id, turn: game.turn })}>
                          Release now
                        </button>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
            <form
              className="addTeam"
              onSubmit={(e) => {
                e.preventDefault()
                if (!teamName.trim()) return
                p.order({ type: 'addTeam', name: teamName.trim(), arriveTurn: joinAt })
                setTeamName('')
                setUnitTeam('newest')
                setJoinTurn(0)
              }}
            >
              <label className="field">
                <span>New team</span>
                <input placeholder="e.g. Recon" value={teamName} onChange={(e) => setTeamName(e.target.value)} />
              </label>
              <label className="field">
                <span>Joins at turn</span>
                <input type="number" min={game.turn} value={joinAt} onChange={(e) => setJoinTurn(Number(e.target.value))} />
              </label>
              <button disabled={!teamName.trim()}>Add team</button>
            </form>
            <div className="toolGroup">
              <span>Place a team's units at their start location</span>
              <div className="inline">
                <select value={teamId} onChange={(e) => setUnitTeam(e.target.value)} aria-label="Team">
                  {game.teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <select value={unitType} onChange={(e) => setUnitType(e.target.value as UnitTypeId)} aria-label="Unit type">
                  {UNIT_TYPE_IDS.map((id) => (
                    <option key={id} value={id}>
                      {UNIT_TYPES[id].name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="chips">
                <button disabled={!teamId} className={p.tool?.kind === 'unit' ? 'on' : ''} onClick={() => p.pick({ kind: 'unit', teamId, unitType })}>
                  Place unit on map
                </button>
                <button className={p.tool?.kind === 'removeUnit' ? 'on' : ''} onClick={() => p.pick({ kind: 'removeUnit' })}>
                  Remove unit
                </button>
              </div>
            </div>
          </section>

          <section>
            <h3>Blind mode</h3>
            <p className="hint">Players see only what their own team's units can see and have passed along the way. Everything else is dark, so they rely on command and the radio. You always see the full map in Admin view.</p>
            <label className="check">
              <input type="checkbox" checked={game.config.blind} onChange={(e) => p.send({ type: 'config', patch: { blind: e.target.checked } })} />
              Blind mode on for players
            </label>
            {game.config.blind && (
              <label className="field joins">
                <span>Sight distance (m)</span>
                <input type="number" min={100} max={5000} step={50} value={game.config.sightM} onChange={(e) => p.send({ type: 'config', patch: { sightM: Number(e.target.value) } })} />
                <small>Aircraft see three times as far.</small>
              </label>
            )}
          </section>

          <section>
            <h3>Weather</h3>
            <Weather game={game} send={p.send} />
          </section>

          <section>
            <h3>Change the map</h3>
            <MapTools tool={p.tool} pick={p.pick} label={p.label} setLabel={p.setLabel} />
          </section>
        </>
      )}

      <section>
        <h3>Scenario</h3>
        <div className="chips">
          {p.live && (
            <button
              className="danger"
              onClick={() => ask('End the scenario now?', 'You can still review the timeline and revert afterwards.', 'End scenario', () => p.send({ type: 'end' }), true)}
            >
              End scenario
            </button>
          )}
          {p.reset && (
            <button
              onClick={() => ask('Reset to the briefing room?', 'The timeline for this run is discarded.', 'Reset', () => p.reset!())}
            >
              Reset to briefing room
            </button>
          )}
          <button onClick={p.onExit}>Back to scenarios</button>
        </div>
      </section>
    </>
  )
}
