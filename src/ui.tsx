import { useEffect, useState, type ReactNode } from 'react'
import { FDR, TERRAIN, TERRAINS, hasFuel } from './engine/data'
import { clockAt, headRos, type Action } from './engine/game'
import { COMPASS, compass } from './engine/hex'
import type { Game, Phase, Terrain, UnitTypeId } from './engine/types'
import { ICONS } from './icons'

export type Send = (a: Action, note?: string) => void

interface Question {
  title: string
  body: string
  yes: string
  danger?: boolean
  run: () => void
}

let present: (q: Question | null) => void = () => undefined

export const ask = (title: string, body: string, yes: string, run: () => void, danger = false) => present({ title, body, yes, run, danger })

export function ConfirmHost() {
  const [q, setQ] = useState<Question | null>(null)
  useEffect(() => {
    present = setQ
    return () => {
      present = () => undefined
    }
  }, [])
  useEffect(() => {
    if (!q) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setQ(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [q])
  if (!q) return null
  return (
    <div className="askVeil" onClick={() => setQ(null)}>
      <div className="askBox" role="alertdialog" aria-modal="true" aria-label={q.title} onClick={(e) => e.stopPropagation()}>
        <h2>{q.title}</h2>
        <p>{q.body}</p>
        <div className="actions">
          <button autoFocus onClick={() => setQ(null)}>
            Cancel
          </button>
          <button
            className={q.danger ? 'danger solid' : 'primary'}
            onClick={() => {
              setQ(null)
              q.run()
            }}
          >
            {q.yes}
          </button>
        </div>
      </div>
    </div>
  )
}

export function useGridToggle() {
  const [on, setOn] = useState(() => localStorage.getItem('fireground.grid') !== '0')
  const toggle = () => {
    localStorage.setItem('fireground.grid', on ? '0' : '1')
    setOn(!on)
  }
  const button = (
    <button className="gridToggle" aria-pressed={on} onClick={toggle}>
      Grid {on ? 'on' : 'off'}
    </button>
  )
  return [on, button] as const
}

const FACES = [[4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]]

export function Die({ n }: { n: number }) {
  return (
    <span className="die" role="img" aria-label={`Die showing ${n}`}>
      {Array.from({ length: 9 }, (_, i) => (
        <i key={i} className={FACES[n - 1]?.includes(i) ? 'on' : ''} />
      ))}
    </span>
  )
}

export function Pips({ value, max }: { value: number; max: number }) {
  return (
    <span className="pips" role="img" aria-label={`${value} of ${max}`}>
      {Array.from({ length: Math.max(max, value) }, (_, i) => (
        <i key={i} className={i < value ? 'on' : ''} />
      ))}
    </span>
  )
}

export function UnitIcon({ type }: { type: UnitTypeId }) {
  return <svg className="unitIcon" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[type] }} />
}

export type Tool =
  | { kind: 'paint'; terrain: Terrain }
  | { kind: 'road' }
  | { kind: 'clear' }
  | { kind: 'ignite' }
  | { kind: 'asset' }
  | { kind: 'water' }
  | { kind: 'evac' }
  | { kind: 'unit'; teamId: string; unitType: UnitTypeId }
  | { kind: 'removeUnit' }

export const sameTool = (a: Tool | null, b: Tool) => !!a && JSON.stringify(a) === JSON.stringify(b)

export const isPaintTool = (t: Tool | null) => !!t && (t.kind === 'paint' || t.kind === 'road' || t.kind === 'clear')

export function applyTool(tool: Tool, k: string, send: Send, label: string) {
  if (tool.kind === 'paint') send({ type: 'paint', key: k, terrain: tool.terrain })
  else if (tool.kind === 'road') send({ type: 'road', key: k, on: true })
  else if (tool.kind === 'clear') send({ type: 'clear', key: k })
  else if (tool.kind === 'ignite') send({ type: 'ignite', key: k })
  else if (tool.kind === 'asset') send({ type: 'asset', key: k, name: label.trim() || 'Asset' })
  else if (tool.kind === 'evac') send({ type: 'evac', key: k, name: label.trim() })
  else if (tool.kind === 'water') send({ type: 'waterPoint', key: k, name: label.trim() || 'Water point' })
  else if (tool.kind === 'unit') send({ type: 'addUnit', teamId: tool.teamId, unitType: tool.unitType, key: k })
}

export const toolName = (t: Tool) =>
  t.kind === 'paint'
    ? `Painting ${TERRAIN[t.terrain].name.toLowerCase()}`
    : { road: 'Drawing roads', clear: 'Clearing cells', ignite: 'Placing ignition points', asset: 'Placing an asset', water: 'Placing a water point', evac: 'Setting evacuation points', unit: 'Deploying a unit', removeUnit: 'Removing units' }[t.kind]

export const PHASE_LABEL: Record<Phase, string> = { setup: 'Draft', lobby: 'Open to join', teams: 'In progress', fire: 'In progress', ended: 'Ended' }

export const pct = (v: number) => `${Math.round(v * 100)}%`

export const turnLabel = (g: Game) => `Turn ${g.turn}${g.config.maxTurns ? ` of ${g.config.maxTurns}` : ''} · ${clockAt(g)}`

export const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`
}

export function TopBar(p: { title?: string; phase?: Phase; chip?: string; admin: boolean; setAdmin: (v: boolean) => void; onHome?: () => void; children?: ReactNode; seat?: { value: string | null; set: (v: string | null) => void; teams: { id: string; name: string }[] } }) {
  return (
    <nav className="topbar">
      <button className="brand" onClick={p.onHome} disabled={!p.onHome}>
        <span className="hexmark" />
        Fireground
      </button>
      {p.onHome && (
        <button className="crumb" onClick={p.onHome}>
          Scenarios
        </button>
      )}
      {p.title !== undefined && <span className="crumbTitle">{p.title || 'Untitled scenario'}</span>}
      {p.phase && <span className={`status ${p.phase}`}>{p.chip ?? PHASE_LABEL[p.phase]}</span>}
      <span className="spacer" />
      {p.children}
      {p.seat && !p.admin && p.seat.teams.length > 0 && (
        <label className="seatPick">
          <span>Playing as</span>
          <select value={p.seat.value ?? ''} onChange={(e) => p.seat?.set(e.target.value || null)}>
            <option value="">Shared screen</option>
            {p.seat.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="role" role="group" aria-label="Role">
        <button className={p.admin ? 'on' : ''} onClick={() => p.setAdmin(true)}>
          Admin
        </button>
        <button className={!p.admin ? 'on' : ''} onClick={() => p.setAdmin(false)}>
          Player
        </button>
      </div>
    </nav>
  )
}

export function Field(p: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`field${p.wide ? ' wide' : ''}`}>
      <span>{p.label}</span>
      {p.children}
      {p.hint && <small>{p.hint}</small>}
    </label>
  )
}

export function Weather({ game, send }: { game: Game; send: Send }) {
  return (
    <div className="fields">
      <Field label="Wind from">
        <select value={Math.round(game.wind.dir / 22.5) % 16} onChange={(e) => send({ type: 'wind', dir: Number(e.target.value) * 22.5, speed: game.wind.speed })}>
          {COMPASS.map((c, i) => (
            <option key={c} value={i}>
              {c}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Wind speed (km/h)">
        <input type="number" min={0} max={120} step={5} value={game.wind.speed} onChange={(e) => send({ type: 'wind', dir: game.wind.dir, speed: Number(e.target.value) })} />
      </Field>
      <Field label="Fire danger rating">
        <select value={game.fdr} onChange={(e) => send({ type: 'fdr', fdr: Number(e.target.value) })}>
          {FDR.map((f, i) => (
            <option key={f.name} value={i}>
              {f.name}
            </option>
          ))}
        </select>
      </Field>
    </div>
  )
}

export function RosTable({ game }: { game: Game }) {
  return (
    <table className="ros">
      <tbody>
        <tr>
          <th>Head fire</th>
          <th>m/min</th>
          <th>m per turn</th>
          <th>cells per turn</th>
        </tr>
        {TERRAINS.filter(hasFuel).map((t) => {
          const r = headRos(game, t)
          return (
            <tr key={t}>
              <td>
                <i className="swatch" style={{ background: TERRAIN[t].color }} /> {TERRAIN[t].name}
              </td>
              <td>{r.toFixed(1)}</td>
              <td>{Math.round(r * game.turnMin)}</td>
              <td>{((r * game.turnMin) / game.grid.cellM).toFixed(1)}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export function WindBadge({ game }: { game: Game }) {
  return (
    <div className="wind">
      <svg viewBox="0 0 40 40" style={{ transform: `rotate(${game.wind.dir + 180}deg)` }}>
        <path d="M20 4 L29 20 L23 20 L23 36 L17 36 L17 20 L11 20 Z" />
      </svg>
      <div>
        <b>
          {compass(game.wind.dir)} {game.wind.speed} km/h
        </b>
        <span style={{ color: FDR[game.fdr].color }}>{FDR[game.fdr].name}</span>
      </div>
    </div>
  )
}

export function MapTools(p: { tool: Tool | null; pick: (t: Tool) => void; label: string; setLabel: (s: string) => void }) {
  const btn = (t: Tool, text: ReactNode) => (
    <button key={JSON.stringify(t)} className={sameTool(p.tool, t) ? 'on' : ''} onClick={() => p.pick(t)}>
      {text}
    </button>
  )
  return (
    <>
      <div className="toolGroup">
        <span>Ground cover</span>
        <div className="chips">
          {TERRAINS.map((t) =>
            btn(
              { kind: 'paint', terrain: t },
              <>
                <i className="swatch" style={{ background: TERRAIN[t].color }} />
                {TERRAIN[t].name}
              </>,
            ),
          )}
          {btn({ kind: 'road' }, 'Road')}
        </div>
      </div>
      <div className="toolGroup">
        <span>Fire</span>
        <div className="chips">
          {btn({ kind: 'ignite' }, 'Ignition point')}
          {btn({ kind: 'clear' }, 'Clear cell')}
        </div>
      </div>
      <div className="toolGroup">
        <span>Assets and water</span>
        <input placeholder="Name, e.g. Primary school or Dam" value={p.label} onChange={(e) => p.setLabel(e.target.value)} />
        <div className="chips">
          {btn({ kind: 'asset' }, 'Place asset')}
          {btn({ kind: 'water' }, 'Place water point')}
          {btn({ kind: 'evac' }, 'Evacuation point')}
        </div>
      </div>
    </>
  )
}
