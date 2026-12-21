import { useEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject } from 'react'
import L from 'leaflet'
import { FDR, TERRAIN, UNIT_TYPES } from '../engine/data'
import { clockAt, hasArrived, headRos, typeOf } from '../engine/game'
import { cellHectares, cellLatLng, cellRef, colRow, compass, dist, pos, toLatLng, type Hex } from '../engine/hex'
import type { Cell, Game, UnitTypeId } from '../engine/types'
import { UnitIcon } from '../ui'

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']
const point = (deg: number) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const MOVE_MS = 2100
const DWELL_MS = 4200
const TEAM_MS = 6500
const TYPE_AT = 750
const HOLD_MS = 1500
const OUT_MS = 950
const safe = (color: string) => (/^#[0-9a-f]{3,8}$/i.test(color) ? color : '#dff12f')

type Kind = 'overview' | 'fire' | 'wind' | 'evac' | 'asset' | 'water' | 'team' | 'end'

interface Roster {
  color: string
  units: { type: UnitTypeId; name: string; detail: string }[]
  members: string[]
}

export interface Stop {
  kind: Kind
  kicker: string
  title: string
  lines: string[]
  at: Hex | null
  span: number
  flow?: { from: { x: number; y: number }; reach: number; perTurn: number }
  team?: Roster
  rings?: Hex[]
  ms?: number
}

const centre = (cells: Hex[]): Hex => {
  const sum = cells.reduce((a, c) => ({ x: a.x + pos(c.q, c.r).x, y: a.y + pos(c.q, c.r).y }), { x: 0, y: 0 })
  const x = sum.x / cells.length
  const y = sum.y / cells.length
  return cells.reduce((best, c) => (Math.hypot(pos(c.q, c.r).x - x, pos(c.q, c.r).y - y) < Math.hypot(pos(best.q, best.r).x - x, pos(best.q, best.r).y - y) ? c : best), cells[0])
}

function groups<T extends Hex>(cells: T[], gap: number): T[][] {
  const out: T[][] = []
  for (const c of cells) {
    const home = out.find((g) => g.some((o) => dist(o, c) <= gap))
    if (home) home.push(c)
    else out.push([c])
  }
  return out
}

export function buildStops(g: Game): Stop[] {
  const cells = Object.values(g.cells)
  const m = (n: number) => Math.round((n * g.grid.cellM) / 50) * 50
  const alight = cells.filter((c) => c.fire === 'burning')
  const edge = (c: Hex) => alight.reduce((best, f) => Math.min(best, dist(f, c)), Infinity)
  const a = ((g.wind.dir + 180) * Math.PI) / 180
  const wind = { x: Math.sin(a), y: Math.cos(a) }
  const ahead = (c: Hex) => {
    if (!alight.length || g.wind.speed <= 0) return false
    let near = alight[0]
    for (const f of alight) if (dist(f, c) < dist(near, c)) near = f
    const dx = pos(c.q, c.r).x - pos(near.q, near.r).x
    const dy = pos(c.q, c.r).y - pos(near.q, near.r).y
    const down = dx * wind.x + dy * wind.y
    return down > 0.5 && Math.abs(dx * wind.y - dy * wind.x) < down * 0.7
  }
  const whereFromFire = (c: Hex) => {
    if (!alight.length) return ''
    let near = alight[0]
    for (const f of alight) if (dist(f, c) < dist(near, c)) near = f
    const dx = pos(c.q, c.r).x - pos(near.q, near.r).x
    const dy = pos(c.q, c.r).y - pos(near.q, near.r).y
    return `${m(edge(c))} m ${point((Math.atan2(dx, dy) * 180) / Math.PI)} of the fire`
  }

  const told = JSON.stringify([g.mission.briefing, g.mission.objectives]).toLowerCase()
  const named = (name: string) => told.includes(name.toLowerCase())

  const stops: Stop[] = []
  const brief = g.mission.briefing.trim()
  stops.push({
    kind: 'overview',
    kicker: g.mission.type || 'Mission',
    title: g.mission.title || 'Untitled scenario',
    lines: [`${g.mission.location || 'Location not set'} · ${clockAt(g)}`, brief.length > 190 ? `${brief.slice(0, 187).trimEnd()}…` : brief].filter(Boolean),
    at: null,
    span: 0,
  })

  const fronts = groups(alight, 4)
    .sort((x, y) => y.length - x.length)
    .slice(0, 3)
  fronts.forEach((front, i) => {
    const fuels = [...new Set(front.map((c) => TERRAIN[c.terrain].name.toLowerCase()))]
    const hot = front.filter((c) => c.intensity >= 3).length
    const at = centre(front)
    const wide = front.reduce((w, c) => Math.max(w, dist(c, at)), 0)
    stops.push({
      kind: 'fire',
      kicker: fronts.length > 1 ? `The fire · front ${i + 1} of ${fronts.length}` : 'The fire',
      title: `${front.length} cell${front.length === 1 ? '' : 's'} alight at ${cellRef(at)}`,
      lines: [
        `About ${(front.length * cellHectares(g.grid)).toFixed(1)} ha burning in ${list(fuels)}.`,
        hot ? `${hot} cell${hot === 1 ? ' is' : 's are'} at the highest intensity.` : 'Still a low-intensity fire, the easiest it will be to stop.',
      ],
      at,
      span: Math.max(1100, (wide * 2 + 8) * g.grid.cellM),
    })
  })

  if (alight.length) {
    const head = alight.reduce((best, c) => (pos(c.q, c.r).x * wind.x + pos(c.q, c.r).y * wind.y > pos(best.q, best.r).x * wind.x + pos(best.q, best.r).y * wind.y ? c : best), alight[0])
    const perTurn = headRos(g, head.terrain) * g.turnMin
    const reach = Math.min(2600, Math.max(500, perTurn * 3))
    const next = cells.filter((c) => c.asset && !c.asset.lost && ahead(c)).sort((x, y) => edge(x) - edge(y))[0]
    const lines =
      g.wind.speed > 0
        ? [`The head fire runs ${point(g.wind.dir + 180)} at about ${Math.round(perTurn / 10) * 10} m per turn in ${TERRAIN[head.terrain].name.toLowerCase()}. The marks show where it could be over the next three turns.`]
        : ['With no wind the fire spreads slowly in every direction.']
    if (next?.asset) lines.push(`First in its path: ${next.asset.name}, ${m(edge(next))} m ahead.`)
    if (g.config.spotting && g.wind.speed >= 30) lines.push('The wind is strong enough to throw spot fires ahead of the front.')
    const p = pos(head.q, head.r)
    stops.push({
      kind: 'wind',
      kicker: 'Conditions',
      title: `Wind ${compass(g.wind.dir)} ${g.wind.speed} km/h · ${FDR[g.fdr].name} danger`,
      lines,
      at: head,
      span: Math.max(1800, reach * 2.4),
      flow:
        g.wind.speed > 0
          ? {
              from: p,
              reach: reach / g.grid.cellM,
              perTurn: perTurn / g.grid.cellM,
            }
          : undefined,
    })
  }

  const mark = stops.length
  for (const c of cells.filter((x) => x.evac).slice(0, 2)) {
    stops.push({
      kind: 'evac',
      kicker: 'Evacuation point',
      title: c.evac!,
      lines: [`${cellRef(c)}${alight.length ? ` · ${whereFromFire(c)}` : ''}`, 'Rescued residents are brought here.'],
      at: c,
      span: 1300,
    })
  }

  const places = groups(
    cells.filter((c) => c.asset && !c.asset.lost && !c.evac).sort((x, y) => edge(x) - edge(y)),
    2,
  )
  const shown = places.slice(0, 6)
  for (const group of shown) {
    const at = centre(group)
    const names = group.map((c) => c.asset!.name).sort((x, y) => Number(named(y)) - Number(named(x)))
    const path = group.some(ahead)
    stops.push({
      kind: 'asset',
      kicker: path ? "Establishment · in the fire's path" : 'Establishment',
      title: names[0],
      lines: [
        names.length > 4 ? `With ${names.slice(1, 4).join(', ')} and ${names.length - 4} more.` : names.length > 1 ? `With ${list(names.slice(1))}.` : '',
        `${cellRef(at)}${alight.length ? ` · ${whereFromFire(at)}` : ''}`,
      ].filter(Boolean),
      at,
      span: 1300,
    })
  }
  const rest = places.slice(6).reduce((n, group) => n + group.length, 0)

  const tanks = groups(
    cells.filter((c) => c.water).sort((x, y) => edge(x) - edge(y)),
    3,
  ).slice(0, 2)
  tanks.forEach((group) => {
    const at = centre(group)
    const host = stops.slice(mark).find((s) => s.at && dist(s.at, at) <= 2)
    if (host) host.lines.push(`Water on hand: ${group[0].water} at ${cellRef(at)}.`)
    else
      stops.push({
        kind: 'water',
        kicker: 'Water',
        title: group[0].water!,
        lines: [`${cellRef(at)}${alight.length ? ` · ${whereFromFire(at)}` : ''}${group.length > 1 ? ` · ${group.length} points here` : ''}`],
        at,
        span: 1300,
      })
  })

  const poi = stops.splice(mark)
  let here: Hex = alight.length ? centre(alight) : (g.units[0] ?? poi[0]?.at ?? { q: 0, r: 0 })
  while (poi.length) {
    let pick = 0
    for (let n = 1; n < poi.length; n++) if (dist(poi[n].at!, here) < dist(poi[pick].at!, here)) pick = n
    const [next] = poi.splice(pick, 1)
    stops.push(next)
    here = next.at!
  }
  stops
    .filter((s) => s.kind === 'water')
    .pop()
    ?.lines.push('Units also refill beside open water and anywhere in town.')
  const lastAsset = stops.filter((s) => s.kind === 'asset').pop()
  if (rest && lastAsset) lastAsset.lines.push(`${rest} more establishment${rest === 1 ? ' is' : 's are'} marked on the map.`)

  const crews = g.teams
    .map((t) => ({
      t,
      units: g.units.filter((u) => u.teamId === t.id && u.status === 'ok'),
    }))
    .filter((x) => x.units.length)
  crews.forEach(({ t, units }, n) => {
    const at = centre(units)
    const held = !hasArrived(g, t.id)
    stops.push({
      kind: 'team',
      kicker: `Team ${n + 1} of ${crews.length}`,
      title: t.name,
      lines: [held ? `Held back: joins at turn ${t.arriveTurn}, at ${cellRef(at)}.` : `Staged at ${cellRef(at)}${alight.length ? ` · ${m(edge(at))} m from the fire` : ''}`],
      at,
      span: 1200,
      rings: units.filter((u, k) => units.findIndex((o) => o.q === u.q && o.r === u.r) === k),
      ms: TEAM_MS,
      team: {
        color: safe(t.color),
        members: t.players,
        units: units.map((u) => {
          const type = typeOf(g, u.type)
          return {
            type: u.type,
            name: u.name.startsWith(`${t.name} `) ? u.name.slice(t.name.length + 1) : u.name,
            detail: `${UNIT_TYPES[u.type].name} · ${type.actions} action${type.actions === 1 ? '' : 's'}${type.water ? ` · ${type.water} water` : ''}`,
          }
        }),
      },
    })
  })

  const first = g.phase === 'lobby' ? (g.teams.find((t) => hasArrived(g, t.id)) ?? g.teams[0]) : g.teams[g.activeTeam]
  if (g.phase === 'lobby')
    stops.push({
      kind: 'end',
      kicker: `Start · ${clockAt(g)}`,
      title: 'Ready to commence',
      lines: [first ? `${first.name} moves first.` : '', 'Turn 1 begins when the scenario master commences.'].filter(Boolean),
      at: null,
      span: 0,
    })
  else
    stops.push({
      kind: 'end',
      kicker: `Turn ${g.turn} · ${clockAt(g)}`,
      title: first ? `${first.name} to move` : 'Ready',
      lines: ['Select a unit to carry on.'],
      at: null,
      span: 0,
    })
  return stops
}

export function Flyover(p: { game: Game; mapRef: MutableRefObject<L.Map | null>; onDone: () => void; onCancel?: () => void; endLabel?: string; skipLabel?: string; hold?: boolean; intro?: boolean }) {
  const stops = useMemo(() => buildStops(p.game), [])
  const still = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(!still)
  const [phase, setPhase] = useState<'in' | 'out' | null>(p.intro ? 'in' : null)
  const phaseNow = useRef(phase)
  phaseNow.current = phase
  const name = p.game.mission.title || 'Untitled scenario'
  const place = [p.game.mission.location, clockAt(p.game)].filter(Boolean).join(' · ')
  const [typed, setTyped] = useState(still ? name.length + place.length : 0)
  const layer = useRef<L.LayerGroup | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const done = useRef(p)
  done.current = p
  const grid = p.game.grid

  const whole = () =>
    L.latLngBounds([cellLatLng(grid, ...hexOf(0, 0)), cellLatLng(grid, ...hexOf(grid.cols - 1, 0)), cellLatLng(grid, ...hexOf(0, grid.rows - 1)), cellLatLng(grid, ...hexOf(grid.cols - 1, grid.rows - 1))])
  const hexOf = (col: number, row: number): [number, number] => {
    const [q, r] = colRow(col, row).split(',').map(Number)
    return [q, r]
  }

  const close = (commit: boolean) => {
    const map = p.mapRef.current
    if (commit || !done.current.onCancel) done.current.onDone()
    else done.current.onCancel()
    setTimeout(() => {
      if (!map || p.mapRef.current !== map) return
      map.invalidateSize()
      map.flyToBounds(whole(), { padding: [30, 30], duration: still ? 0 : 1 })
    }, 560)
  }

  useEffect(() => {
    document.body.classList.toggle('flyTitle', !!phase)
    return () => document.body.classList.remove('flyTitle')
  }, [phase])

  useEffect(() => {
    if (phase === 'out') {
      const t = setTimeout(() => setPhase(null), still ? 0 : OUT_MS)
      return () => clearTimeout(t)
    }
    if (phase !== 'in') return
    const total = name.length + place.length
    if (typed >= total) {
      const t = setTimeout(() => setPhase('out'), HOLD_MS)
      return () => clearTimeout(t)
    }
    const gap = typed === 0 ? TYPE_AT : typed === name.length ? 320 : typed < name.length ? Math.min(70, 1900 / name.length) : Math.min(34, 800 / Math.max(1, place.length))
    const t = setTimeout(() => setTyped(typed + 1), gap)
    return () => clearTimeout(t)
  }, [phase, typed])
  const finish = () => close(true)

  useEffect(() => {
    return () => {
      layer.current?.remove()
      layer.current = null
    }
  }, [])

  useEffect(() => {
    const map = p.mapRef.current
    const stop = stops[i]
    if (!map || !stop || phase === 'in') return
    map.invalidateSize()
    const pane = map.getPane('flyover') ?? map.createPane('flyover')
    pane.style.zIndex = '640'
    pane.style.pointerEvents = 'none'
    layer.current?.remove()
    const group = L.layerGroup().addTo(map)
    layer.current = group
    const opts = {
      duration: still ? 0 : MOVE_MS / 1000,
      easeLinearity: 0.18,
      animate: !still,
    }
    if (!stop.at) {
      map.flyToBounds(whole(), {
        ...opts,
        paddingTopLeft: [30, 30],
        paddingBottomRight: [30, (card.current?.offsetHeight ?? 0) + 40],
      })
    } else {
      const at = cellLatLng(grid, stop.at.q, stop.at.r)
      const width = Math.max(320, map.getSize().x)
      const zoom = Math.min(17, Math.log2((156543.03392 * Math.cos((grid.lat * Math.PI) / 180) * width) / stop.span))
      const focus = stop.flow
        ? toLatLng(grid, stop.flow.from.x + Math.sin(((p.game.wind.dir + 180) * Math.PI) / 180) * stop.flow.reach * 0.45, stop.flow.from.y + Math.cos(((p.game.wind.dir + 180) * Math.PI) / 180) * stop.flow.reach * 0.45)
        : at
      const z = Math.round(zoom * 4) / 4
      const lift = ((card.current?.offsetHeight ?? 0) + 20) / 2
      map.flyTo(map.unproject(map.project(focus, z).add([0, lift]), z), z, opts)
      if (!stop.flow)
        for (const c of stop.rings ?? [stop.at])
          L.marker(cellLatLng(grid, c.q, c.r), {
            pane: 'flyover',
            interactive: false,
            icon: L.divIcon({
              className: 'mkwrap',
              iconSize: [0, 0],
              html: `<div class="flyRing is-${stop.kind}"${stop.team ? ` style="--ring:${stop.team.color}"` : ''}><i></i><i></i></div>`,
            }),
          }).addTo(group)
    }
    if (stop.flow) {
      const a = ((p.game.wind.dir + 180) * Math.PI) / 180
      const dir = { x: Math.sin(a), y: Math.cos(a) }
      const side = { x: dir.y, y: -dir.x }
      const svg = L.svg({ pane: 'flyover' })
      for (const off of [-1.4, 0, 1.4]) {
        const from = {
          x: stop.flow.from.x + side.x * off + dir.x * 0.6,
          y: stop.flow.from.y + side.y * off + dir.y * 0.6,
        }
        const len = stop.flow.reach * (off ? 0.82 : 1)
        L.polyline([toLatLng(grid, from.x, from.y), toLatLng(grid, from.x + dir.x * len, from.y + dir.y * len)], {
          renderer: svg,
          className: `flyFlow${off ? ' side' : ''}`,
          interactive: false,
        }).addTo(group)
      }
      const tip = toLatLng(grid, stop.flow.from.x + dir.x * (stop.flow.reach + 0.6), stop.flow.from.y + dir.y * (stop.flow.reach + 0.6))
      L.marker(tip, {
        pane: 'flyover',
        interactive: false,
        icon: L.divIcon({
          className: 'mkwrap',
          iconSize: [0, 0],
          html: `<div class="flyTip" style="transform:translate(-50%,-50%) rotate(${p.game.wind.dir + 180}deg)"></div>`,
        }),
      }).addTo(group)
      for (let turn = 1; turn <= 3; turn++) {
        const d = stop.flow.perTurn * turn
        if (d > stop.flow.reach + 0.01) break
        const at = toLatLng(grid, stop.flow.from.x + dir.x * (d + 0.6) + side.x * 0.7, stop.flow.from.y + dir.y * (d + 0.6) + side.y * 0.7)
        L.marker(at, {
          pane: 'flyover',
          interactive: false,
          zIndexOffset: 100000,
          icon: L.divIcon({
            className: 'mkwrap',
            iconSize: [0, 0],
            html: `<div class="flyTick" style="animation-delay:${0.5 + turn * 0.35}s">+${turn} turn${turn === 1 ? '' : 's'}</div>`,
          }),
        }).addTo(group)
      }
    }
  }, [i, phase === 'in'])

  const span = stops[i]?.ms ?? MOVE_MS + DWELL_MS

  useEffect(() => {
    if (!playing || phase) return
    const t = setTimeout(() => {
      if (i < stops.length - 1) setI(i + 1)
      else if (p.hold) setPlaying(false)
      else finish()
    }, span)
    return () => clearTimeout(t)
  }, [i, playing, phase])

  useEffect(() => {
    const map = p.mapRef.current
    const hold = () => setPlaying(false)
    map?.on('dragstart', hold)
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(false)
      else if (phaseNow.current === 'in') setPhase('out')
      else if (e.key === 'ArrowRight') setI((n) => Math.min(stops.length - 1, n + 1))
      else if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1))
      else if (e.key === ' ') {
        e.preventDefault()
        setPlaying((v) => !v)
      }
    }
    window.addEventListener('keydown', keys)
    return () => {
      map?.off('dragstart', hold)
      window.removeEventListener('keydown', keys)
    }
  }, [])

  const stop = stops[i]
  if (!stop) return null
  const last = i === stops.length - 1

  return (
    <>
      <div className="flyVeil" aria-hidden="true" />
      {phase && (
        <div className={`flyIntro ${phase}`} onClick={() => setPhase('out')}>
          <div className="flyBand top" />
          <div className="flyBand bottom" />
          <div className="flyPlate">
            <div>
              <small>{p.game.mission.type || 'Mission'}</small>
              <h1 className={`${name.length > 26 ? 'long' : ''}${typed < name.length ? ' typing' : ''}`}>{name.slice(0, typed) || '\u00a0'}</h1>
              <p className={typed >= name.length && typed < name.length + place.length ? 'typing' : ''}>{place.slice(0, Math.max(0, typed - name.length)) || '\u00a0'}</p>
            </div>
          </div>
        </div>
      )}
      {phase !== 'in' && (
        <div className={`flyCard is-${stop.kind}`} role="dialog" aria-label="Map tour" ref={card} style={stop.team ? ({ '--dot': stop.team.color } as CSSProperties) : undefined}>
          <div className="flyBars" aria-hidden="true">
            {stops.map((_, n) => (
              <span key={n} className={n < i ? 'done' : n === i ? 'now' : ''}>
                {n === i && !phase && (
                  <i
                    key={`${i}-${playing}`}
                    style={{
                      animationDuration: `${span}ms`,
                      animationPlayState: playing ? 'running' : 'paused',
                    }}
                  />
                )}
              </span>
            ))}
          </div>
          <div className="flyText" key={i}>
            <small>{stop.kicker}</small>
            <h2>{stop.title}</h2>
            {stop.lines.map((line, n) => (
              <p key={n}>{line}</p>
            ))}
            {stop.team && (
              <div className="flyTeam">
                <ul>
                  {stop.team.units.map((u, n) => (
                    <li key={n} style={{ animationDelay: `${0.35 + n * 0.09}s` }}>
                      <span className="flyIco" style={{ background: stop.team!.color }}>
                        <UnitIcon type={u.type} />
                      </span>
                      <b>{u.name}</b>
                      <span>{u.detail}</span>
                    </li>
                  ))}
                </ul>
                <div className="flyCrew">
                  <small>Members</small>
                  {stop.team.members.length ? stop.team.members.map((who) => <span key={who}>{who}</span>) : <em>No one has joined yet</em>}
                </div>
              </div>
            )}
          </div>
          <div className="flyRow">
            <span className="flyCount">
              {i + 1} / {stops.length}
            </span>
            <button onClick={() => setI(Math.max(0, i - 1))} disabled={i === 0} aria-label="Previous stop">
              ‹
            </button>
            <button onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause the tour' : 'Play the tour'}>
              {playing ? 'Pause' : 'Play'}
            </button>
            <button onClick={() => (last ? finish() : setI(i + 1))} aria-label="Next stop">
              ›
            </button>
            <button className="flySkip" onClick={finish}>
              {last ? (p.endLabel ?? 'Done') : (p.skipLabel ?? 'Skip tour')}
            </button>
          </div>
        </div>
      )}
    </>
  )
}
