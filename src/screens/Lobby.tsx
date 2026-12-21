import { useRef, useState } from 'react'
import type L from 'leaflet'
import type { ScreenProps } from '../App'
import { MapView, NONE, NO_ROUTES } from '../MapView'
import { FDR, TERRAIN, UNIT_TYPES } from '../engine/data'
import { clockAt, typeOf } from '../engine/game'
import { cellRef, compass } from '../engine/hex'
import { maskGame, vision } from '../engine/vision'
import { TopBar, WindBadge, duration, useGridToggle } from '../ui'
import { Flyover } from './Flyover'

const noop = () => undefined

export function Lobby({ game, send, admin, setAdmin, onExit, seat }: ScreenProps) {
  const [name, setName] = useState('')
  const [hover, setHover] = useState<string | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const [grid, gridButton] = useGridToggle()
  const [fly, setFly] = useState<'preview' | 'commence' | null>(null)

  const hc = hover ? game.cells[hover] : null
  const assets = Object.values(game.cells).filter((c) => c.asset)
  const mine = !admin && seat.value ? (game.teams.find((t) => t.id === seat.value) ?? null) : null
  const everyone = mine ? [mine.id] : game.teams.map((t) => t.id)
  const fog = game.config.blind && !admin ? vision(game, everyone) : null
  const view = fog ? maskGame(game, fog, everyone) : game
  const waters = Object.values(game.cells).filter((c) => c.water)
  const joined = game.teams.reduce((n, t) => n + t.players.length, 0)
  const me = name.trim()

  return (
    <>
      <TopBar title={game.mission.title} phase={game.phase} admin={admin} setAdmin={setAdmin} onHome={onExit} seat={{ ...seat, teams: game.teams }} />
      <div className={`workspace${fly ? ' cinema' : ''}`}>
        <div className={`stage${fly ? ' flying' : ''}`}>
          <MapView game={view} fog={fog} selected={null} reach={NONE} targets={NONE} routes={NO_ROUTES} paintMode={false} grid={grid} onCell={noop} onUnit={noop} onHover={setHover} mapRef={mapRef} />
          <WindBadge game={game} />
          {gridButton}
          {fly === 'preview' && <Flyover game={view} mapRef={mapRef} intro onDone={() => setFly(null)} />}
          {fly === 'commence' && <Flyover game={view} mapRef={mapRef} intro hold endLabel="Commence scenario" skipLabel="Skip and commence" onCancel={() => setFly(null)} onDone={() => send({ type: 'start' })} />}
          <div className="readout">
            {hc ? (
              <>
                <b>{cellRef(hc)}</b> {TERRAIN[hc.terrain].name}
                {hc.road ? ', road' : ''}
                {hc.fire === 'burning' ? ', fire' : ''}
                {hc.asset ? `, ${hc.asset.name}` : ''}
                {hc.water ? `, ${hc.water}` : ''}
              </>
            ) : (
              <>
                1 cell = {game.grid.cellM} m · 1 turn = {game.turnMin} min
              </>
            )}
          </div>
        </div>

        <aside className="panel">
          <div className="panelBody briefing">
            <p className="eyebrow">
              {game.mission.type} · {game.mission.location}
            </p>
            <h2 className="missionTitle">{game.mission.title}</h2>
            <div className="facts">
              <div>
                <span>Starts</span>
                <b>{clockAt(game)}</b>
              </div>
              <div>
                <span>Length</span>
                <b>{game.config.maxTurns ? duration(game.config.maxTurns * game.turnMin) : 'Open'}</b>
              </div>
              <div>
                <span>Turns</span>
                <b>{game.turnMin} min</b>
              </div>
              <div>
                <span>Wind</span>
                <b>
                  {compass(game.wind.dir)} {game.wind.speed}
                </b>
              </div>
              <div>
                <span>Fire danger</span>
                <b>{FDR[game.fdr].name}</b>
              </div>
              <div>
                <span>Grid</span>
                <b>{game.grid.cellM} m</b>
              </div>
            </div>

            {game.mission.briefing && (
              <>
                <h3>Briefing</h3>
                <p className="briefingText">{game.mission.briefing}</p>
              </>
            )}

            <h3>Objectives</h3>
            <ol className="objectives">
              {game.mission.objectives.map((o, i) => (
                <li key={i}>{o.text}</li>
              ))}
            </ol>

            {assets.length > 0 && (
              <>
                <h3>Assets to protect</h3>
                <p className="tags">
                  {assets.map((c) => (
                    <span key={cellRef(c)}>
                      {c.asset!.name} <small>{cellRef(c)}</small>
                    </span>
                  ))}
                </p>
              </>
            )}
            {waters.length > 0 && (
              <>
                <h3>Water points</h3>
                <p className="tags water">
                  {waters.map((c) => (
                    <span key={cellRef(c)}>
                      {c.water} <small>{cellRef(c)}</small>
                    </span>
                  ))}
                </p>
              </>
            )}

            <h3>
              Join a team <small>{joined} joined</small>
            </h3>
            <input className="nameInput" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
            {game.teams.map((t) => (
              <div key={t.id} className={`teamCard${mine?.id === t.id ? ' mine' : ''}`} style={{ borderLeftColor: t.color }}>
                <div className="inline">
                  <b>
                    {t.name}
                    {t.arriveTurn > 1 && <small className="joinsLater"> joins at turn {t.arriveTurn}</small>}
                    {mine?.id === t.id && <small className="youHere"> this device</small>}
                  </b>
                  <button className="primary" disabled={!me || t.players.some((p) => p.toLowerCase() === me.toLowerCase())} onClick={() => {
                      send({ type: 'join', teamId: t.id, name: me })
                      if (!admin) seat.set(t.id)
                    }}
                  >
                    Join {t.name}
                  </button>
                </div>
                <ul className="kit">
                  {game.units
                    .filter((u) => u.teamId === t.id)
                    .map((u) => {
                      const type = typeOf(game, u.type)
                      return (
                        <li key={u.id}>
                          <b>{UNIT_TYPES[u.type].name}</b>
                          <span>
                            at {cellRef(u)} · {type.actions} actions{type.water ? ` · ${type.water} water loads` : ''}
                          </span>
                        </li>
                      )
                    })}
                </ul>
                <p className="tags people">
                  {t.players.length ? (
                    t.players.map((p) => (
                      <span key={p}>
                        {p}
                        <button aria-label={`Remove ${p}`} onClick={() => send({ type: 'leave', teamId: t.id, name: p })}>
                          ×
                        </button>
                      </span>
                    ))
                  ) : (
                    <em>No one yet</em>
                  )}
                </p>
              </div>
            ))}
          </div>

          <footer className="panelFoot">
            {admin ? (
              <>
                <button disabled={!!fly} onClick={() => send({ type: 'unpublish' })}>
                  Back to setup
                </button>
                <button disabled={!!fly} onClick={() => setFly('preview')}>
                  ▶ Map tour
                </button>
                <button className="primary" disabled={!!fly} onClick={() => setFly('commence')}>
                  Commence scenario
                </button>
              </>
            ) : (
              <>
                <p className="waiting">Waiting for the scenario master to commence.</p>
                <button disabled={!!fly} onClick={() => setFly('preview')}>
                  ▶ Map tour
                </button>
              </>
            )}
          </footer>
        </aside>
      </div>
    </>
  )
}
