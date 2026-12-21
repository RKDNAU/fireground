import { useRef, useState } from 'react'
import type L from 'leaflet'
import type { ScreenProps } from '../App'
import { MapView, NONE, NO_ROUTES } from '../MapView'
import { ACTIONS, CARDS, FDR, MISSION_TYPES, TERRAIN, UNIT_TYPES, UNIT_TYPE_IDS } from '../engine/data'
import { cellRef, compass, key } from '../engine/hex'
import type { Game } from '../engine/types'
import { searchPlaces, type Place } from '../geocode'
import { importOsm } from '../osm'
import { Field, MapTools, RosTable, TopBar, Weather, WindBadge, applyTool, duration, isPaintTool, sameTool, toolName, type Tool } from '../ui'

const STEPS = [
  { id: 'location', label: 'Location' },
  { id: 'mission', label: 'Mission' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'variables', label: 'Variables' },
  { id: 'terrain', label: 'Terrain and fire' },
  { id: 'teams', label: 'Teams' },
  { id: 'review', label: 'Review' },
] as const

type StepId = (typeof STEPS)[number]['id']

const DOMAIN = { ground: 'Ground', air: 'Air', water: 'Water' }

function issues(game: Game): Record<StepId, string[]> {
  const cells = Object.values(game.cells)
  const pool = UNIT_TYPE_IDS.filter((id) => game.config.equipment[id].enabled && game.config.equipment[id].count > 0)
  const out: Record<StepId, string[]> = { location: [], mission: [], equipment: [], variables: [], terrain: [], teams: [], review: [] }
  if (!game.mission.location.trim()) out.location.push('Name the location')
  if (!game.mission.title.trim()) out.mission.push('Give the mission a title')
  if (!game.mission.objectives.length) out.mission.push('Add at least one objective')
  if (!pool.length) out.equipment.push('Make at least one type of equipment available')
  if (!cells.some((c) => c.fire === 'burning')) out.terrain.push('Place at least one ignition point')
  if (!game.teams.length) out.teams.push('Add at least one team')
  for (const t of game.teams) if (!game.units.some((u) => u.teamId === t.id)) out.teams.push(`${t.name} has no units deployed`)
  out.review = STEPS.flatMap((s) => (s.id === 'review' ? [] : out[s.id]))
  return out
}

const time = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

export function Builder({ game, send, admin, setAdmin, onExit }: ScreenProps) {
  const [step, setStep] = useState<StepId>('location')
  const [tool, setTool] = useState<Tool | null>(null)
  const [label, setLabel] = useState('')
  const [hover, setHover] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [places, setPlaces] = useState<Place[]>([])
  const [searchNote, setSearchNote] = useState('')
  const [importNote, setImportNote] = useState('')
  const [objective, setObjective] = useState('')
  const [teamName, setTeamName] = useState('')
  const mapRef = useRef<L.Map | null>(null)

  const problems = issues(game)
  const index = STEPS.findIndex((s) => s.id === step)
  const cells = Object.values(game.cells)
  const placed = (id: string) => game.units.filter((u) => u.type === id).length
  const go = (id: StepId) => {
    setStep(id)
    setTool(null)
  }
  const pick = (t: Tool) => setTool(sameTool(tool, t) ? null : t)

  const onCell = (k: string) => {
    if (tool) applyTool(tool, k, send, label)
  }
  const onUnit = (id: string) => {
    const u = game.units.find((x) => x.id === id)
    if (!u) return
    if (tool?.kind === 'removeUnit') send({ type: 'removeUnit', unitId: id })
    else onCell(key(u.q, u.r))
  }

  const search = async () => {
    if (!query.trim()) return
    setSearchNote('Searching…')
    setPlaces([])
    try {
      const found = await searchPlaces(query.trim())
      setPlaces(found)
      setSearchNote(found.length ? '' : 'No places found. Try a town or locality name.')
    } catch {
      setSearchNote('Place search is unavailable right now. Pan the map instead, then centre the grid on it.')
    }
  }

  const choose = (place: Place) => {
    send({ type: 'grid', grid: { lat: place.lat, lng: place.lng } })
    send({ type: 'mission', patch: { location: place.name } })
    setPlaces([])
    setSearchNote(`Grid centred on ${place.name}.`)
  }

  const runImport = async () => {
    setImportNote('Fetching map data. This can take up to a minute…')
    try {
      const data = await importOsm(game)
      send({ type: 'import', data })
      setImportNote(`Imported ${Object.keys(data.terrain).length} terrain cells, ${data.counts.roads} road cells, ${data.counts.assets} establishments and ${data.counts.water} water points.`)
    } catch (e) {
      setImportNote(`Import failed: ${e instanceof Error ? e.message : 'unknown error'}`)
    }
  }

  const exportGame = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(game)], { type: 'application/json' }))
    a.download = `${(game.mission.title || 'scenario').replace(/[^\w-]+/g, '-').toLowerCase()}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const hc = hover ? game.cells[hover] : null
  const widthKm = (game.grid.cols * game.grid.cellM) / 1000
  const heightKm = (game.grid.rows * game.grid.cellM * 0.866) / 1000
  const enabledCards = CARDS.filter((c) => game.config.cards[c.id] !== false).length

  return (
    <>
      <TopBar title={game.mission.title} phase={game.phase} admin={admin} setAdmin={setAdmin} onHome={onExit}>
        <button onClick={exportGame}>Export</button>
      </TopBar>
      <div className="workspace">
        <div className="stage">
          <MapView game={game} selected={null} reach={NONE} targets={NONE} routes={NO_ROUTES} paintMode={isPaintTool(tool)} onCell={onCell} onUnit={onUnit} onHover={setHover} mapRef={mapRef} />
          <WindBadge game={game} />
          <div className="readout">
            {hc ? (
              <>
                <b>{cellRef(hc)}</b> {TERRAIN[hc.terrain].name}
                {hc.road ? ', road' : ''}
                {hc.fire === 'burning' ? ', ignition point' : ''}
                {hc.asset ? `, ${hc.asset.name}` : ''}
                {hc.water ? `, ${hc.water}` : ''}
              </>
            ) : (
              <>
                1 cell = {game.grid.cellM} m · 1 turn = {game.turnMin} min · {widthKm.toFixed(1)} × {heightKm.toFixed(1)} km
              </>
            )}
          </div>
          {tool && (
            <div className="prompt">
              {toolName(tool)}: click{isPaintTool(tool) ? ' or drag' : ''} on the map
              <button onClick={() => setTool(null)}>Done</button>
            </div>
          )}
        </div>

        <aside className="panel">
          <ol className="stepper">
            {STEPS.map((s, i) => (
              <li key={s.id}>
                <button className={`${s.id === step ? 'on' : ''} ${problems[s.id].length ? '' : 'ok'}`} onClick={() => go(s.id)}>
                  <b>{problems[s.id].length ? i + 1 : '✓'}</b>
                  {s.label}
                </button>
              </li>
            ))}
          </ol>

          <div className="panelBody">
            {step === 'location' && (
              <>
                <h2>Where is it happening?</h2>
                <p className="lead">Search for a place, or pan the map and drop the grid on what you see.</p>
                <form
                  className="inline"
                  onSubmit={(e) => {
                    e.preventDefault()
                    search()
                  }}
                >
                  <input placeholder="Town, locality or landmark" value={query} onChange={(e) => setQuery(e.target.value)} />
                  <button className="primary">Search</button>
                </form>
                {searchNote && <p className="hint">{searchNote}</p>}
                {places.length > 0 && (
                  <ul className="results">
                    {places.map((p) => (
                      <li key={p.label}>
                        <button onClick={() => choose(p)}>
                          <b>{p.name}</b>
                          <span>{p.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <button
                  onClick={() => {
                    const c = mapRef.current?.getCenter()
                    if (c) send({ type: 'grid', grid: { lat: c.lat, lng: c.lng } })
                  }}
                >
                  Centre grid on current map view
                </button>
                <Field label="Location name" wide hint="Shown to players in the briefing.">
                  <input value={game.mission.location} placeholder="e.g. Jindabyne" onChange={(e) => send({ type: 'mission', patch: { location: e.target.value } })} />
                </Field>
                <h3>Grid and scale</h3>
                <div className="fields">
                  <Field label="Cell size (m)">
                    <input type="number" min={20} max={1000} step={10} value={game.grid.cellM} onChange={(e) => send({ type: 'grid', grid: { cellM: Number(e.target.value) } })} />
                  </Field>
                  <Field label="Columns">
                    <input type="number" min={5} max={90} value={game.grid.cols} onChange={(e) => send({ type: 'grid', grid: { cols: Number(e.target.value) } })} />
                  </Field>
                  <Field label="Rows">
                    <input type="number" min={5} max={70} value={game.grid.rows} onChange={(e) => send({ type: 'grid', grid: { rows: Number(e.target.value) } })} />
                  </Field>
                </div>
                <p className="hint">
                  Covers {widthKm.toFixed(1)} km × {heightKm.toFixed(1)} km, centred on {game.grid.lat.toFixed(4)}, {game.grid.lng.toFixed(4)}. Changing the grid size keeps what is already painted.
                </p>
              </>
            )}

            {step === 'mission' && (
              <>
                <h2>What is the mission?</h2>
                <p className="lead">This is what players read in the briefing room before the scenario commences.</p>
                <Field label="Mission title" wide>
                  <input value={game.mission.title} placeholder="e.g. Operation Ridgeline" onChange={(e) => send({ type: 'mission', patch: { title: e.target.value } })} />
                </Field>
                <Field label="Mission type" wide>
                  <select value={game.mission.type} onChange={(e) => send({ type: 'mission', patch: { type: e.target.value } })}>
                    {MISSION_TYPES.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Briefing" wide>
                  <textarea rows={5} value={game.mission.briefing} placeholder="Situation, what is expected to happen, and what the teams are being asked to do." onChange={(e) => send({ type: 'mission', patch: { briefing: e.target.value } })} />
                </Field>
                <h3>Objectives</h3>
                <ul className="list">
                  {game.mission.objectives.map((o, i) => (
                    <li key={i}>
                      <span>{o.text}</span>
                      <button aria-label="Remove objective" onClick={() => send({ type: 'objectiveRemove', index: i })}>
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
                <form
                  className="inline"
                  onSubmit={(e) => {
                    e.preventDefault()
                    send({ type: 'objectiveAdd', text: objective })
                    setObjective('')
                  }}
                >
                  <input placeholder="e.g. Keep the fire north of the highway" value={objective} onChange={(e) => setObjective(e.target.value)} />
                  <button disabled={!objective.trim()}>Add</button>
                </form>
                <h3>Time</h3>
                <div className="fields">
                  <Field label="Start time">
                    <input
                      type="time"
                      value={time(game.config.startMin)}
                      onChange={(e) => {
                        const [h, m] = e.target.value.split(':').map(Number)
                        if (!Number.isNaN(h) && !Number.isNaN(m)) send({ type: 'config', patch: { startMin: h * 60 + m } })
                      }}
                    />
                  </Field>
                  <Field label="Turn length (min)">
                    <input type="number" min={1} max={60} value={game.turnMin} onChange={(e) => send({ type: 'settings', turnMin: Number(e.target.value) })} />
                  </Field>
                  <Field label="Turn limit" hint="0 for no limit">
                    <input type="number" min={0} max={200} value={game.config.maxTurns} onChange={(e) => send({ type: 'config', patch: { maxTurns: Number(e.target.value) } })} />
                  </Field>
                  <Field label="Minutes per action">
                    <input type="number" min={0} max={30} step={0.5} value={game.config.actionMin} onChange={(e) => send({ type: 'config', patch: { actionMin: Number(e.target.value) } })} />
                  </Field>
                </div>
                <p className="hint">
                  {game.config.maxTurns
                    ? `Runs ${time(game.config.startMin)} to ${time((game.config.startMin + game.config.maxTurns * game.turnMin) % 1440)}, ${duration(game.config.maxTurns * game.turnMin)} of scenario time.`
                    : `Starts at ${time(game.config.startMin)} and runs until the scenario master ends it.`}{' '}
                  Travel and actions both draw on a unit's {game.turnMin} minutes each turn.
                </p>
              </>
            )}

            {step === 'equipment' && (
              <>
                <h2>What can be deployed?</h2>
                <p className="lead">Choose the equipment available for this mission, how many of each, and how each performs.</p>
                {UNIT_TYPE_IDS.map((id) => {
                  const base = UNIT_TYPES[id]
                  const e = game.config.equipment[id]
                  return (
                    <div key={id} className={`equip ${e.enabled ? '' : 'off'}`}>
                      <label className="equipHead">
                        <input type="checkbox" checked={e.enabled} onChange={(ev) => send({ type: 'equipment', id, patch: { enabled: ev.target.checked, count: ev.target.checked && !e.count ? 1 : e.count } })} />
                        <b>{base.name}</b>
                        <span>
                          {DOMAIN[base.domain]} · {base.can.map((a) => ACTIONS[a]).join(', ')}
                        </span>
                      </label>
                      {e.enabled && (
                        <div className="fields">
                          <Field label="Available" hint={`${placed(id)} deployed`}>
                            <input type="number" min={placed(id)} max={20} value={e.count} onChange={(ev) => send({ type: 'equipment', id, patch: { count: Number(ev.target.value) } })} />
                          </Field>
                          <Field label="Actions per turn">
                            <input type="number" min={1} max={4} value={e.actions} onChange={(ev) => send({ type: 'equipment', id, patch: { actions: Number(ev.target.value) } })} />
                          </Field>
                          {base.water > 0 && (
                            <Field label="Water loads">
                              <input type="number" min={1} max={12} value={e.water} onChange={(ev) => send({ type: 'equipment', id, patch: { water: Number(ev.target.value) } })} />
                            </Field>
                          )}
                          <Field label="Speed (%)" hint={`${Math.round(Math.max(...Object.values(base.speed)) * e.speedPct / 100)} km/h at best`}>
                            <input type="number" min={25} max={300} step={5} value={e.speedPct} onChange={(ev) => send({ type: 'equipment', id, patch: { speedPct: Number(ev.target.value) } })} />
                          </Field>
                        </div>
                      )}
                    </div>
                  )
                })}
              </>
            )}

            {step === 'variables' && (
              <>
                <h2>Conditions and rules</h2>
                <p className="lead">Set the weather the scenario opens with and how the fire and the curly cards behave.</p>
                <h3>Opening weather</h3>
                <Weather game={game} send={send} />
                <h3>Fire behaviour</h3>
                <div className="fields">
                  <Field label="Fire speed (%)" hint="100 is the standard rate">
                    <input type="number" min={10} max={400} step={10} value={game.config.rosPct} onChange={(e) => send({ type: 'config', patch: { rosPct: Number(e.target.value) } })} />
                  </Field>
                </div>
                <label className="check">
                  <input type="checkbox" checked={game.variable} onChange={(e) => send({ type: 'settings', variable: e.target.checked })} />
                  Roll fire behaviour dice each turn (rate varies from ×0.6 to ×1.5)
                </label>
                <label className="check">
                  <input type="checkbox" checked={game.config.spotting} onChange={(e) => send({ type: 'config', patch: { spotting: e.target.checked } })} />
                  Allow spot fires ahead of the front in winds of 30 km/h or more
                </label>
                <label className="check">
                  <input type="checkbox" checked={game.config.blind} onChange={(e) => send({ type: 'config', patch: { blind: e.target.checked } })} />
                  Blind mode: players only see what their own units can see and have passed. Command (Admin view) sees everything
                </label>
                {game.config.blind && (
                  <label className="field joins">
                    <span>Sight distance (m)</span>
                    <input type="number" min={100} max={5000} step={50} value={game.config.sightM} onChange={(e) => send({ type: 'config', patch: { sightM: Number(e.target.value) } })} />
                    <small>Aircraft see three times as far.</small>
                  </label>
                )}
                <RosTable game={game} />
                <h3>
                  Curly cards <small>{enabledCards} in the deck</small>
                </h3>
                <div className="deck">
                  {CARDS.map((c) => (
                    <label key={c.id} className="check" title={c.text}>
                      <input type="checkbox" checked={game.config.cards[c.id] !== false} onChange={(e) => send({ type: 'cardEnable', cardId: c.id, on: e.target.checked })} />
                      {c.title}
                    </label>
                  ))}
                </div>
              </>
            )}

            {step === 'terrain' && (
              <>
                <h2>Terrain, assets and fire</h2>
                <p className="lead">Pull the ground cover, roads, establishments and water points from the map, then adjust by hand and place the fire.</p>
                <button className="primary" onClick={runImport}>
                  Import from the map
                </button>
                {importNote && <p className="hint">{importNote}</p>}
                <MapTools tool={tool} pick={pick} label={label} setLabel={setLabel} />
                <p className="hint">
                  {cells.filter((c) => c.fire === 'burning').length} ignition points · {cells.filter((c) => c.asset).length} assets · {cells.filter((c) => c.water).length} water points ·{' '}
                  {cells.filter((c) => c.road).length} road cells
                </p>
              </>
            )}

            {step === 'teams' && (
              <>
                <h2>Teams and deployment</h2>
                <p className="lead">Create the teams players will join, then place each team's units on the map from the equipment pool.</p>
                {game.teams.map((t) => (
                  <div key={t.id} className="teamCard" style={{ borderLeftColor: t.color }}>
                    <div className="inline">
                      <input value={t.name} aria-label="Team name" onChange={(e) => send({ type: 'renameTeam', teamId: t.id, name: e.target.value })} />
                      <button className="danger" onClick={() => send({ type: 'removeTeam', teamId: t.id })}>
                        Remove team
                      </button>
                    </div>
                    <label className="field joins">
                      <span>Joins at turn</span>
                      <input type="number" min={1} max={game.config.maxTurns || 999} value={t.arriveTurn} onChange={(e) => send({ type: 'teamArrive', teamId: t.id, turn: Number(e.target.value) })} />
                      <small>{t.arriveTurn > 1 ? `Held back until turn ${t.arriveTurn}. Its units wait at their start positions.` : 'On the fireground from the start.'}</small>
                    </label>
                    <ul className="list">
                      {game.units
                        .filter((u) => u.teamId === t.id)
                        .map((u) => (
                          <li key={u.id}>
                            <span>
                              {UNIT_TYPES[u.type].name} at {cellRef(u)}
                            </span>
                            <button aria-label={`Remove ${u.name}`} onClick={() => send({ type: 'removeUnit', unitId: u.id })}>
                              ×
                            </button>
                          </li>
                        ))}
                    </ul>
                    <div className="chips">
                      {UNIT_TYPE_IDS.filter((id) => game.config.equipment[id].enabled).map((id) => {
                        const left = game.config.equipment[id].count - placed(id)
                        const t2: Tool = { kind: 'unit', teamId: t.id, unitType: id }
                        return (
                          <button key={id} disabled={left <= 0} className={sameTool(tool, t2) ? 'on' : ''} onClick={() => pick(t2)}>
                            + {UNIT_TYPES[id].name} <small>{left} left</small>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
                <form
                  className="inline"
                  onSubmit={(e) => {
                    e.preventDefault()
                    send({ type: 'addTeam', name: teamName })
                    setTeamName('')
                  }}
                >
                  <input placeholder="New team name, e.g. Alpha" value={teamName} onChange={(e) => setTeamName(e.target.value)} />
                  <button disabled={!teamName.trim()}>Add team</button>
                </form>
                <p className="hint">Ground units cannot be placed on water or fire. Fire boats go on water.</p>
              </>
            )}

            {step === 'review' && (
              <>
                <h2>Review and open</h2>
                <p className="lead">Opening the scenario moves it to the briefing room, where players join a team before it commences.</p>
                <dl className="summary">
                  <dt>Mission</dt>
                  <dd>
                    {game.mission.title || 'Untitled'} · {game.mission.type}
                  </dd>
                  <dt>Location</dt>
                  <dd>
                    {game.mission.location || 'Not named'} · {widthKm.toFixed(1)} × {heightKm.toFixed(1)} km at {game.grid.cellM} m per cell
                  </dd>
                  <dt>Time</dt>
                  <dd>
                    Starts {time(game.config.startMin)} · {game.turnMin} min turns · {game.config.maxTurns ? `${game.config.maxTurns} turns` : 'no turn limit'}
                  </dd>
                  <dt>Weather</dt>
                  <dd>
                    {compass(game.wind.dir)} at {game.wind.speed} km/h · {FDR[game.fdr].name}
                  </dd>
                  <dt>Forces</dt>
                  <dd>
                    {game.teams.length} teams · {game.units.length} units · {enabledCards} curly cards
                  </dd>
                </dl>
                {problems.review.length > 0 ? (
                  <>
                    <h3>Still to do</h3>
                    <ul className="todo">
                      {STEPS.filter((s) => s.id !== 'review' && problems[s.id].length).map((s) => (
                        <li key={s.id}>
                          <button onClick={() => go(s.id)}>{s.label}</button>
                          <span>{problems[s.id].join('. ')}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="ready">Everything is set. Ready to open.</p>
                )}
              </>
            )}
          </div>

          <footer className="panelFoot">
            <button disabled={index === 0} onClick={() => go(STEPS[index - 1].id)}>
              Back
            </button>
            {step === 'review' ? (
              <button className="primary" disabled={problems.review.length > 0} onClick={() => send({ type: 'publish' })}>
                Open briefing room
              </button>
            ) : (
              <button className="primary" onClick={() => go(STEPS[index + 1].id)}>
                Next: {STEPS[index + 1].label}
              </button>
            )}
          </footer>
        </aside>
      </div>
    </>
  )
}
