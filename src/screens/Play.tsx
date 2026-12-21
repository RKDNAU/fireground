import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type L from 'leaflet'
import type { ScreenProps } from '../App'
import { MapView, type RouteLine, type Tip } from '../MapView'
import { ACTIONS, FDR, TERRAIN, UNIT_TYPES, type CardDef } from '../engine/data'
import { arrival, canRadio, clockAt, evacPoints, hasArrived, isActive, nearestRefill, nearestSafe, pathTo, rollSpec, routeMinutes, summary, targets, travelField, typeOf, type Action } from '../engine/game'
import { RING1, cellLatLng, cellRef, compass, dist, key } from '../engine/hex'
import type { ActionId, Cell, Game, Unit } from '../engine/types'
import { maskGame, sighting, vision } from '../engine/vision'
import { OUTCOME, RollPop, type RollAsk } from './RollPop'
import { Flyover } from './Flyover'
import { Sitrep } from './Sitrep'
import { TOUR, TOUR_KEY, TourCoach, type TourCtx } from './Tour'
import { isLive, rowsOf, type Step } from '../journal'
import { Die, Pips, RosTable, TopBar, UnitIcon, WindBadge, applyTool, isPaintTool, pct, sameTool, toolName, useGridToggle, type Tool } from '../ui'
import { PlayMaster } from './PlayMaster'
import { PlayTimeline } from './PlayTimeline'

interface Props extends ScreenProps {
  steps: Step[]
  stateAt: (n: number) => Game
  revert: (n: number) => void
  branch: (n: number, label: number) => void
  setNote: (n: number, text: string) => void
  reset: (() => void) | null
  tour: boolean
}

type Tab = 'orders' | 'situation' | 'radio' | 'timeline' | 'master'


const HELP: Record<ActionId, string> = {
  attack: 'Knock down a burning cell within reach',
  wet: 'Wet down unburnt ground ahead of the fire for 3 turns',
  line: 'Cut a containment line in a neighbouring cell',
  backburn: 'Burn out a neighbouring cell from a road, line or burnt ground',
  refill: 'Fill up beside open water, at a water point, or anywhere in town',
  rescue: 'Pick up residents sheltering next to the unit, then carry them to an evacuation point',
  dropoff: 'Set the residents down at this evacuation point',
  surveil: 'Stop and take a good look: maps the fire around the unit, as far as the smoke allows',
}

function whyNot(g: Game, u: Unit, a: ActionId) {
  const t = typeOf(g, u.type)
  if (u.status !== 'ok') return 'Out of the exercise'
  if (!hasArrived(g, u.teamId)) return 'This team has not joined yet'
  if (g.phase !== 'teams' || g.teams[g.activeTeam]?.id !== u.teamId) return "Not this team's turn"
  if (u.disabled > 0) return 'Out of action'
  if (t.domain === 'air' && g.effects.airGrounded > 0) return 'Aircraft are grounded'
  if (u.actions <= 0) return 'No actions left this turn'
  if (u.mp + 1e-9 < g.config.actionMin) return 'Not enough time left this turn'
  if ((a === 'attack' || a === 'wet') && t.water > 0 && u.water <= 0) return 'Out of water, refill first'
  const none: Record<ActionId, string> = {
    attack: 'No fire within reach',
    wet: 'Nothing to wet down within reach',
    line: 'No open ground next to the unit',
    backburn: 'Needs a road, line or burnt ground to start from',
    refill: u.water >= t.water ? 'Already full' : 'Not beside open water, a water point or a town hydrant',
    rescue: u.aboard > 0 ? 'Already carrying residents, drop them off first' : 'No one to rescue next to the unit',
    dropoff: 'Not at an open evacuation point',
    surveil: 'Only needed in blind mode',
  }
  return none[a]
}

function unitStatus(g: Game, u: Unit) {
  if (u.status === 'lost') return 'Out of the exercise'
  const notes: string[] = []
  if (u.aboard > 0) notes.push('residents aboard')
  if (u.disabled > 0) notes.push('out of action')
  if (u.fatigue > 0) notes.push('fatigued')
  if (UNIT_TYPES[u.type].domain === 'air' && g.effects.airGrounded > 0) notes.push('grounded')
  if (g.effects.comms[u.teamId]) notes.push('no comms')
  return notes.join(', ')
}

const teamVar = (color: string | undefined) => ({ '--team': color ?? '#888' }) as CSSProperties

export function Play(p: Props) {
  const { admin, steps } = p
  const [sel, setSel] = useState<string | null>(null)
  const [pending, setPending] = useState<ActionId | null>(null)
  const [plan, setPlan] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool | null>(null)
  const [label, setLabel] = useState('')
  const [card, setCard] = useState<CardDef | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [tab, setTab] = useState<Tab>(p.game.phase === 'ended' ? 'timeline' : 'orders')
  const [viewN, setViewN] = useState<number | null>(null)
  const [trails, setTrails] = useState(false)
  const [hoverUnit, setHoverUnit] = useState<string | null>(null)
  const [sosAt, setSosAt] = useState<string | null>(null)
  const [sitrep, setSitrep] = useState(false)
  const [tourAt, setTourAt] = useState<number | null>(p.tour ? 0 : null)
  const adminWas = useRef(admin)
  const [fly, setFly] = useState(false)
  const [rollAt, setRollAt] = useState<number | null>(null)
  const [rollAsk, setRollAsk] = useState<{ unitId: string; action: ActionId; key: string } | null>(null)
  const [rollSeq, setRollSeq] = useState(0)
  const askRoll = (unitId: string, action: ActionId, k: string) => {
    setRollAsk({ unitId, action, key: k })
    setRollAt(null)
    setRollSeq((n) => n + 1)
  }
  const [radioText, setRadioText] = useState('')
  const [radioTo, setRadioTo] = useState<'all' | 'command'>('all')
  const [grid, gridButton] = useGridToggle()
  const mapRef = useRef<L.Map | null>(null)

  const past = useMemo(() => (viewN !== null && viewN < steps.length ? p.stateAt(viewN) : null), [viewN, steps])
  const game = past ?? p.game
  const locked = past !== null
  const mine = !admin && p.seat.value ? (game.teams.find((t) => t.id === p.seat.value) ?? null) : null
  const myTurn = !mine || game.phase !== 'teams' || game.teams[game.activeTeam]?.id === mine.id
  const live = isLive(game) && !locked && myTurn
  const rows = useMemo(() => rowsOf(steps), [steps])
  const viewRow = viewN === null ? rows.length : (rows.find((r) => r.n >= viewN)?.i ?? rows.length)

  useEffect(() => {
    if (viewN !== null && viewN > steps.length) setViewN(null)
  }, [viewN, steps.length])

  useEffect(() => {
    if (!admin && tab === 'master') setTab('orders')
    if (!admin && p.game.config.blind && tab === 'timeline') setTab('orders')
  }, [admin, tab, p.game.config.blind])

  const send = (a: Action) => {
    if (locked) return
    setViewN(null)
    p.send(a)
  }
  const order = (a: Action) => {
    if (locked) return
    setViewN(null)
    setRollAt(a.type === 'act' ? steps.length : null)
    setRollAsk(null)
    p.send(a, note)
    setNote('')
  }

  const unit = game.units.find((u) => u.id === sel) ?? null
  const team = game.teams[game.activeTeam] ?? null
  const stats = useMemo(() => summary(game), [game])
  const blind = game.config.blind && !admin
  const visionTeams = useMemo(() => (mine ? [mine.id] : team ? [team.id] : game.teams.map((t) => t.id)), [mine, team, game.teams])
  const fog = useMemo(() => (blind ? vision(game, visionTeams) : null), [blind, game, visionTeams])
  const view = useMemo(() => (fog ? maskGame(game, fog, visionTeams) : game), [fog, game, visionTeams])

  const field = useMemo(() => (unit && live && !pending && !tool && !card ? travelField(game, unit) : null), [game, unit, live, pending, tool, card])
  const reach = useMemo(() => {
    const out: Record<string, number> = {}
    if (field && unit) for (const k in field.cost) if (field.cost[k] <= unit.mp + 1e-9) out[k] = field.cost[k]
    return out
  }, [field, unit])
  const targetMap = useMemo(() => {
    const out: Record<string, string> = {}
    if (card?.target === 'cell' || !unit || !pending || !live) return out
    for (const k of targets(game, unit, pending)) out[k] = pct(rollSpec(game, unit, pending, k).chance)
    return out
  }, [game, unit, pending, card, live])

  useEffect(() => {
    if (plan && (!field || field.cost[plan] === undefined)) setPlan(null)
  }, [plan, field])

  const probe = useMemo(() => {
    const u = game.units.find((x) => x.id === hoverUnit)
    if (!u || u.status !== 'ok') return null
    const here = key(u.q, u.r)
    const f = travelField(game, u, Infinity, true)
    let nearest: Cell | null = null
    let cells = Infinity
    let best: string | null = null
    let cost = Infinity
    for (const k in view.cells) {
      const c = view.cells[k]
      if (c.fire !== 'burning') continue
      const d = dist(c, u)
      if (d < cells) {
        cells = d
        nearest = c
      }
      for (const cand of [k, ...RING1.map(([dq, dr]) => key(c.q + dq, c.r + dr))]) {
        const m = cand === here ? 0 : f.cost[cand]
        if (m !== undefined && m < cost) {
          cost = m
          best = cand
        }
      }
    }
    const path = best && best !== here ? pathTo(f, here, best) : null
    const team = game.teams.findIndex((t) => t.id === u.teamId)
    const joins = game.teams[team]?.arriveTurn ?? 1
    const wait = joins > game.turn ? (joins - game.turn) * game.turnMin : game.phase !== 'teams' || team < game.activeTeam ? game.turnMin : game.turnMin - u.mp
    return { u, nearest, metres: Math.round(cells * game.grid.cellM), cost: best ? cost : null, eta: best ? arrival(game, { ...u, mp: game.turnMin - wait }, cost) : null, path }
  }, [game, hoverUnit])

  const refillAt = useMemo(() => {
    if (!unit || unit.status !== 'ok') return null
    const t = typeOf(game, unit.type)
    return t.water > 0 && unit.water < t.water ? nearestRefill(game, unit) : null
  }, [game, unit])
  const refillCell = refillAt && refillAt.minutes > 0 ? game.cells[refillAt.key] : null
  const safeAt = useMemo(() => (unit && unit.status === 'ok' && unit.aboard > 0 ? nearestSafe(game, unit) : null), [game, unit])
  const safeCell = safeAt && safeAt.minutes > 0 ? game.cells[safeAt.key] : null

  const tip = useMemo((): Tip | null => {
    if (!probe) return null
    const { u } = probe
    const type = typeOf(game, u.type)
    const lines = [u.name, `${type.name} at ${cellRef(u)}`]
    const status = unitStatus(game, u)
    if (!hasArrived(game, u.teamId)) lines.push(`Joins at turn ${game.teams.find((t) => t.id === u.teamId)?.arriveTurn}`)
    else if (status) lines.push(status)
    else if (isActive(game, u)) lines.push(`${Math.floor(u.mp + 1e-9)} min and ${u.actions} action${u.actions === 1 ? '' : 's'} left${type.water ? `, water ${u.water}/${type.water}` : ''}`)
    else if (type.water) lines.push(`Water ${u.water}/${type.water}`)
    if (u.route.length) {
      const eta = arrival(game, u, routeMinutes(game, u))
      lines.push(`En route to ${cellRef(game.cells[u.route[u.route.length - 1]])}, arriving ${eta.clock}`)
    }
    if (u.aboard > 0) {
      const safe = nearestSafe(game, u)
      lines.push(!safe ? 'Residents aboard, no open evacuation point in reach' : safe.minutes === 0 ? `Residents aboard: can drop off here (${safe.place})` : `Residents aboard: evacuate to ${safe.place}, ${cellRef(game.cells[safe.key])}, ${safe.minutes.toFixed(1)} min`)
    }
    if (type.water > 0 && u.water < type.water) {
      const spot = nearestRefill(game, u)
      lines.push(!spot ? 'Nowhere to refill' : spot.minutes === 0 ? `Can refill here (${spot.source})` : `Nearest refill ${cellRef(game.cells[spot.key])}: ${spot.source}, ${spot.minutes.toFixed(1)} min`)
    }
    if (!probe.nearest) lines.push(blind ? 'No fire in sight' : 'No active fire')
    else {
      lines.push(`Nearest fire ${cellRef(probe.nearest)}: ${probe.metres >= 1000 ? `${(probe.metres / 1000).toFixed(1)} km` : `${probe.metres} m`} away`)
      if (probe.cost === null || !probe.eta) lines.push('No route to the fire edge')
      else if (probe.cost === 0) lines.push('At the fire edge now')
      else lines.push(`${probe.cost.toFixed(1)} min travel, there by ${probe.eta.clock}${probe.eta.turn > game.turn ? ` (turn ${probe.eta.turn})` : ''}`)
    }
    return { q: u.q, r: u.r, lines }
  }, [probe, game])

  const routes = useMemo(() => {
    const out: RouteLine[] = []
    const colorOf = (u: Unit) => game.teams.find((t) => t.id === u.teamId)?.color ?? '#fff'
    const cells = (keys: string[]) => keys.map((k) => game.cells[k]).filter(Boolean)
    for (const u of view.units) if ((trails || locked || u.id === hoverUnit) && u.trail.length > 1) out.push({ points: cells(u.trail), color: colorOf(u), kind: 'trail' })
    if (probe?.path) out.push({ points: [probe.u, ...cells(probe.path)], color: '#ffb300', kind: 'probe' })
    for (const u of view.units) if (u.status === 'ok' && u.route.length) out.push({ points: [u, ...cells(u.route)], color: colorOf(u), kind: 'route' })
    if (unit && field && plan) {
      const path = pathTo(field, key(unit.q, unit.r), plan)
      if (path) out.push({ points: [unit, ...cells(path)], color: '#ffffff', kind: 'plan' })
    }
    return out
  }, [game, view, unit, field, plan, trails, locked, hoverUnit, probe])

  const clear = () => {
    setPending(null)
    setPlan(null)
    setCard(null)
    setTool(null)
    setSosAt(null)
    setRollAsk(null)
  }

  const pick = (t: Tool) => {
    const next = sameTool(tool, t) ? null : t
    clear()
    setTool(next)
  }

  const select = (id: string | null) => {
    setSel(id)
    setPending(null)
    setRollAsk(null)
    setPlan(null)
    if (id) setTab('orders')
  }

  const onCell = (k: string) => {
    if (card) {
      if (card.target === 'cell') {
        order({ type: 'card', cardId: card.id, key: k })
        setCard(null)
        if (card.id === 'civilians' && game.cells[k] && !game.cells[k].civilians && game.cells[k].fire !== 'burning' && game.cells[k].terrain !== 'water') {
          setSosAt(cellRef(game.cells[k]))
          setLabel('')
          setTool({ kind: 'evac' })
        }
      }
      return
    }
    if (tool) {
      applyTool(tool, k, send, label)
      return
    }
    if (unit && pending && targetMap[k] !== undefined) {
      askRoll(unit.id, pending, k)
      return
    }
    if (unit && field && reach[k] !== undefined) {
      order({ type: 'move', unitId: unit.id, key: k })
      setPlan(null)
      return
    }
    if (unit && field && field.cost[k] !== undefined) {
      setPlan(k)
      return
    }
    select(game.units.find((u) => u.status === 'ok' && key(u.q, u.r) === k)?.id ?? null)
  }

  const onUnit = (id: string) => {
    const u = game.units.find((x) => x.id === id)
    if (!u) return
    const k = key(u.q, u.r)
    if (card) {
      if (card.target === 'unit') {
        order({ type: 'card', cardId: card.id, unitId: id })
        setCard(null)
      } else onCell(k)
      return
    }
    if (tool?.kind === 'removeUnit') {
      send({ type: 'removeUnit', unitId: id })
      return
    }
    if (tool || (unit && pending && targetMap[k] !== undefined)) {
      onCell(k)
      return
    }
    select(id === sel ? null : id)
  }

  const chooseAction = (a: ActionId) => {
    if (!unit) return
    setPlan(null)
    if (a === 'surveil') {
      setPending(null)
      askRoll(unit.id, a, key(unit.q, unit.r))
      return
    }
    if (a === 'refill' || a === 'dropoff') {
      order({ type: 'act', unitId: unit.id, action: a, key: key(unit.q, unit.r) })
      return
    }
    setRollAsk(null)
    setPending(pending === a ? null : a)
  }

  const exportGame = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(p.game)], { type: 'application/json' }))
    a.download = `${(p.game.mission.title || 'scenario').replace(/[^\w-]+/g, '-').toLowerCase()}-turn-${p.game.turn}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const stepRow = (delta: number) => {
    const i = rows.findIndex((r) => r.n >= (viewN ?? steps.length))
    const next = rows[Math.max(0, Math.min(rows.length - 1, (i < 0 ? rows.length - 1 : i) + delta))]
    if (next) setViewN(next.n)
  }

  const showCell = (at: { q: number; r: number } | null) => {
    const map = mapRef.current
    if (!map || !at) return
    const to = cellLatLng(p.game.grid, at.q, at.r)
    if (!map.getBounds().pad(-0.2).contains(to)) map.panTo(to)
  }
  const tourCtx = (): TourCtx => ({
    game: p.game,
    rows,
    select,
    setTab,
    setAdmin: p.setAdmin,
    order: (a) => {
      setViewN(null)
      setRollAt(a.type === 'act' ? steps.length : null)
      setRollAsk(null)
      p.send(a)
    },
    askRoll,
    setSitrep,
    setViewN,
    show: showCell,
  })
  const tourNext = () => {
    if (tourAt === null) return
    const to = tourAt + 1
    if (to >= TOUR.length) return tourEnd()
    TOUR[to].enter?.(tourCtx())
    setTourAt(to)
  }
  const tourEnd = () => {
    setTourAt(null)
    setViewN(null)
    setSitrep(false)
    setRollAsk(null)
    p.setAdmin(adminWas.current)
    p.onExit()
  }
  useEffect(() => {
    if (!p.tour) return
    sessionStorage.removeItem(TOUR_KEY)
    TOUR[0].enter?.(tourCtx())
  }, [])

  const viewed = viewN === null ? null : (rows.find((r) => r.n >= viewN) ?? null)
  const focus = useMemo(() => {
    if (!viewed) return null
    const a = viewed.step.action as { key?: string; unitId?: string }
    const c = a.key ? game.cells[a.key] : null
    const u = a.unitId ? game.units.find((x) => x.id === a.unitId) : null
    const at = c ?? u
    return at ? { q: at.q, r: at.r, label: `Step ${viewed.i}`, kind: 'step' as const } : null
  }, [viewed, game])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !focus) return
    const at = cellLatLng(game.grid, focus.q, focus.r)
    if (!map.getBounds().pad(-0.15).contains(at)) map.panTo(at)
  }, [viewN])

  const rolled = !locked && rollAt !== null && steps.length > rollAt ? game.lastRoll : null
  const askUnit = rollAsk ? game.units.find((u) => u.id === rollAsk.unitId) : null
  let ask: RollAsk | null = null
  if (!locked && rollAsk && askUnit && isActive(game, askUnit) && targets(game, askUnit, rollAsk.action).includes(rollAsk.key)) {
    const s = rollSpec(game, askUnit, rollAsk.action, rollAsk.key)
    const ref = cellRef(game.cells[rollAsk.key])
    ask = { unitName: askUnit.name, action: ACTIONS[rollAsk.action], where: rollAsk.action === 'surveil' ? `From ${ref}` : `Target ${ref}`, tn: s.tn, mods: s.mods, chance: s.chance }
  }
  const hc = hover ? view.cells[hover] : null
  const hcSeen = fog && hover && !fog.now.has(hover) ? sighting(game, visionTeams, hover) : null
  const spec = unit && pending && hover && targetMap[hover] !== undefined ? rollSpec(game, unit, pending, hover) : null
  const hoverTravel = unit && field && hover && field.cost[hover] !== undefined ? arrival(game, unit, field.cost[hover]) : null
  const planEta = unit && field && plan && field.cost[plan] !== undefined ? arrival(game, unit, field.cost[plan]) : null
  const enRoute = unit && unit.route.length ? arrival(game, unit, routeMinutes(game, unit)) : null

  const evacs = useMemo(() => evacPoints(game), [game])

  const guide = locked
    ? `Step ${viewRow} of ${rows.length}, turn ${viewed?.step.turn ?? game.turn} at ${viewed?.step.clock ?? ''}: ${viewed?.step.title ?? ''}. This is the fireground just after it. Orders are paused.`
    : card
      ? `${card.title}: click a ${card.target === 'unit' ? 'unit' : 'location'} on the map`
      : tool?.kind === 'evac'
        ? `${sosAt ? `Residents trapped at ${sosAt}. ` : ''}Click where they can be evacuated to. Click an existing point to close it.${evacs.length ? ` ${evacs.length} set so far.` : ''}`
        : tool
          ? `${toolName(tool)}: click on the map`
        : unit && pending
          ? `${ACTIONS[pending]}: click a pink cell. The percentage is the chance of success.`
          : unit && plan
            ? 'Longer trip planned. Confirm it with Go in the Orders panel.'
            : unit && live && isActive(game, unit)
              ? `${unit.name}: click a white cell to move now, a cell further away to plan a trip, or pick an action.`
              : game.phase === 'teams' && team && mine && !myTurn
                ? `${team.name} are moving. ${mine.name} goes when their turn comes round.`
              : game.phase === 'teams' && team
                ? `${team.name}'s turn. Select one of their units on the map or in the list.`
                : game.phase === 'fire'
                  ? 'Every team has moved. The scenario master now resolves the fire.'
                  : 'Scenario ended. Open the Timeline to review decisions and paths.'

  const unitCard = (u: Unit) => {
    const type = typeOf(game, u.type)
    const color = game.teams.find((t) => t.id === u.teamId)?.color
    const active = isActive(game, u)
    const eta = u.route.length && u.status === 'ok' ? arrival(game, u, routeMinutes(game, u)) : null
    const status = unitStatus(game, u) || (eta ? `en route to ${cellRef(game.cells[u.route[u.route.length - 1]])}, arriving ${eta.clock}` : '')
    return (
      <li key={u.id}>
        <button className={`unitCard${u.id === sel ? ' on' : ''}${u.status === 'lost' ? ' gone' : ''}${active ? '' : ' idle'}`} style={teamVar(color)} onClick={() => onUnit(u.id)} onMouseEnter={() => setHoverUnit(u.id)} onMouseLeave={() => setHoverUnit(null)} aria-pressed={u.id === sel}>
          <span className="chit">
            <UnitIcon type={u.type} />
          </span>
          <span className="who">
            <b>{u.name}</b>
            <small>
              {cellRef(u)}
              {status ? ` · ${status}` : ''}
            </small>
          </span>
          <span className="meters">
            {active && (
              <span>
                <i className="timeBar">
                  <i style={{ width: `${Math.min(100, (u.mp / game.turnMin) * 100)}%` }} />
                </i>
                {Math.floor(u.mp + 1e-9)} min
              </span>
            )}
            {active && (
              <span>
                Actions <Pips value={u.actions} max={type.actions} />
              </span>
            )}
            {type.water > 0 && (
              <span>
                Water <Pips value={u.water} max={type.water} />
              </span>
            )}
          </span>
        </button>
        {u.id === sel && unit && (
          <div className="orderPanel" style={teamVar(color)}>
            {enRoute && (
              <div className="travel">
                <span>
                  En route to <b>{cellRef(game.cells[unit.route[unit.route.length - 1]])}</b>, {routeMinutes(game, unit).toFixed(1)} min to go, arriving <b>{enRoute.clock}</b> (turn {enRoute.turn})
                </span>
                <button className="primary" disabled={!active || locked} onClick={() => order({ type: 'move', unitId: unit.id, key: unit.route[unit.route.length - 1] })}>
                  Continue
                </button>
                <button disabled={!active || locked} onClick={() => order({ type: 'halt', unitId: unit.id })}>
                  Hold position
                </button>
              </div>
            )}
            {planEta && plan && (
              <div className="travel plan">
                <span>
                  Travel to <b>{cellRef(game.cells[plan])}</b>: {field!.cost[plan].toFixed(1)} min, arriving <b>{planEta.clock}</b> (turn {planEta.turn})
                </span>
                <button
                  className="primary"
                  onClick={() => {
                    order({ type: 'move', unitId: unit.id, key: plan })
                    setPlan(null)
                  }}
                >
                  Go
                </button>
                <button onClick={() => setPlan(null)}>Cancel</button>
              </div>
            )}
            {live && active && (
              <p className="moveHint">
                <b>Move:</b> click the map. White cells are reachable this turn; anything further becomes a multi-turn trip.
              </p>
            )}
            <ul className="actionList">
              {type.can
                .filter((a) => a !== 'dropoff' || unit.aboard > 0)
                .filter((a) => a !== 'surveil' || game.config.blind)
                .map((a) => {
                const ok = live && targets(game, unit, a).length > 0
                return (
                  <li key={a}>
                    <button className={`actionBtn${pending === a ? ' on' : ''}`} disabled={!ok} onClick={() => chooseAction(a)}>
                      <b>{ACTIONS[a]}</b>
                      <small>{ok || locked ? HELP[a] : whyNot(game, unit, a)}</small>
                      <em>{game.config.actionMin} min</em>
                    </button>
                    {a === 'dropoff' && safeCell && safeAt && (
                      <div className="refillHint safe">
                        <span>
                          Nearest evacuation point: <b>{safeAt.place}</b> at {cellRef(safeCell)}, {safeAt.minutes.toFixed(1)} min away
                        </span>
                        {live && active && <button onClick={() => onCell(safeAt.key)}>Go there</button>}
                      </div>
                    )}
                    {a === 'dropoff' && !safeAt && (
                      <div className="refillHint safe">
                        {evacs.length === 0
                          ? 'No evacuation point has been set. The scenario master sets them in the Master tab.'
                          : evacs.some((e) => e.open)
                            ? 'This unit cannot reach an open evacuation point.'
                            : 'Every evacuation point is too close to the fire. The scenario master needs to set a new one.'}
                      </div>
                    )}
                    {a === 'refill' && refillCell && refillAt && (
                      <div className="refillHint">
                        <span>
                          Nearest: <b>{refillAt.source}</b> at {cellRef(refillCell)}, {refillAt.minutes.toFixed(1)} min away
                        </span>
                        {live && active && <button onClick={() => onCell(refillAt.key)}>Go there</button>}
                      </div>
                    )}
                    {a === 'refill' && unit.water < type.water && !refillAt && <div className="refillHint">No water source this unit can reach.</div>}
                  </li>
                )
              })}
            </ul>
            {spec && (
              <p className="oddsLine">
                Needs {spec.tn}+ on two dice
                {spec.mods.map((m) => `, ${m.label} ${m.value > 0 ? '+' : ''}${m.value}`).join('')} · <b>{pct(spec.chance)}</b>
              </p>
            )}
            {live && game.teams[game.activeTeam]?.id === unit.teamId && unit.status === 'ok' && (
              <form
                className="radioBox"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!radioText.trim() || !canRadio(game, unit)) return
                  p.send({ type: 'radio', unitId: unit.id, to: radioTo, text: radioText })
                  setRadioText('')
                }}
              >
                <span className="radioHead">Radio · one message per turn, costs no time</span>
                {game.effects.comms[unit.teamId] ? (
                  <p className="hint">Comms blackout: this team cannot transmit.</p>
                ) : unit.radioed ? (
                  <p className="hint">Already transmitted this turn: “{[...game.radio].reverse().find((m) => m.unitId === unit.id)?.text}”</p>
                ) : (
                  <>
                    <div className="seg">
                      <button type="button" className={radioTo === 'all' ? 'on' : ''} onClick={() => setRadioTo('all')}>
                        All teams
                      </button>
                      <button type="button" className={radioTo === 'command' ? 'on' : ''} onClick={() => setRadioTo('command')}>
                        Command
                      </button>
                    </div>
                    <div className="inline">
                      <input maxLength={280} placeholder={radioTo === 'all' ? 'e.g. Fire has crossed the highway at D16' : 'e.g. Requesting a second tanker at D16'} value={radioText} onChange={(e) => setRadioText(e.target.value)} />
                      <button className="primary" disabled={!radioText.trim()}>
                        Send
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}
            {live && active && (
              <label className="field">
                <span>Reason for the next order (optional, saved to the timeline)</span>
                <input placeholder="e.g. Protect the school before the wind change" value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
            )}
          </div>
        )}
      </li>
    )
  }

  const teamsInOrder = blind && mine ? [mine] : blind && team ? [team] : team && game.phase === 'teams' ? [team, ...game.teams.filter((t) => t !== team)] : game.teams

  return (
    <>
      <TopBar title={p.game.mission.title} phase={p.game.phase} admin={admin} setAdmin={p.setAdmin} onHome={p.onExit} seat={{ ...p.seat, teams: p.game.teams }}>
        <button onClick={exportGame}>Export scenario</button>
      </TopBar>
      <div className={`workspace${fly && !locked ? ' cinema' : ''}`}>
        <div className={`stage withBar${locked ? ' locked' : ''}${fly && !locked ? ' flying' : ''}`}>
          <div className="turnbar">
            <div className="clock">
              <b>{clockAt(game)}</b>
              <span>
                Turn {game.turn}
                {game.config.maxTurns ? ` of ${game.config.maxTurns}` : ''}
              </span>
            </div>
            <ol className="seq" aria-label="Turn order">
              {game.teams.map((t, i) => (
                <li key={t.id} className={!hasArrived(game, t.id) ? 'later' : game.phase === 'teams' && i === game.activeTeam ? 'now' : game.phase !== 'teams' || i < game.activeTeam ? 'done' : ''} style={teamVar(t.color)}>
                  {t.name}
                  {!hasArrived(game, t.id) && ` · turn ${t.arriveTurn}`}
                </li>
              ))}
              <li className={`fireStep${game.phase === 'fire' ? ' now' : ''}`}>Fire spreads</li>
            </ol>
            <div className="turnAction">
              {locked ? (
                <>
                  <span className="viewing">
                    Step {viewRow} of {rows.length}
                  </span>
                  <button onClick={() => stepRow(-1)} aria-label="Earlier step">
                    ‹
                  </button>
                  <button onClick={() => stepRow(1)} aria-label="Later step">
                    ›
                  </button>
                  <button className="primary" onClick={() => setViewN(null)}>
                    Back to live
                  </button>
                </>
              ) : game.phase === 'teams' && team && !myTurn ? (
                <span className="viewing">Waiting for {team.name}</span>
              ) : game.phase === 'teams' && team ? (
                <button
                  className="primary"
                  onClick={() => {
                    select(null)
                    order({ type: 'endTeam' })
                  }}
                >
                  End {team.name} turn
                </button>
              ) : game.phase === 'fire' ? (
                admin ? (
                  <button
                    className="primary"
                    onClick={() => {
                      setSitrep(true)
                      order({ type: 'resolveFire' })
                    }}
                  >
                    Resolve fire spread
                  </button>
                ) : (
                  <span className="viewing">Waiting for the scenario master</span>
                )
              ) : (
                <span className="viewing">Scenario ended</span>
              )}
            </div>
          </div>

          <MapView game={view} fog={fog} selected={sel} reach={reach} targets={targetMap} routes={routes} paintMode={!card && !locked && isPaintTool(tool)} grid={grid} tip={tip} beacon={focus ? focus : safeCell ? { q: safeCell.q, r: safeCell.r, label: 'Evacuate here', kind: 'safe' } : refillCell ? { q: refillCell.q, r: refillCell.r, label: 'Refill', kind: 'refill' } : null} onUnitHover={setHoverUnit} onCell={onCell} onUnit={onUnit} onHover={setHover} mapRef={mapRef} />
          <WindBadge game={game} />
          <div className="prompt">
            {guide}
            {(card || tool || pending) && !locked && <button onClick={clear}>{tool?.kind === 'evac' ? 'Done' : 'Cancel'}</button>}
          </div>
          {gridButton}
          <details className="legend">
            <summary>Map key</summary>
            <ul>
              <li>
                <i className="k fire3" /> Fire, hottest: large core, fast flicker
              </li>
              <li>
                <i className="k fire1" /> Fire, low: small ember, slow glow
              </li>
              <li>
                <i className="k burnt" /> Burnt
              </li>
              {blind && (
                <li>
                  <i className="k stale" /> Fire as last seen, may have moved
                </li>
              )}
              <li>
                <i className="k line" /> Containment line
              </li>
              <li>
                <i className="k wet" /> Wet down
              </li>
              <li>
                <i className="k reach" /> Reachable this turn
              </li>
              <li>
                <i className="k target" /> Action target
              </li>
              <li>
                <i className="k route" /> Ordered route
              </li>
              <li>
                <i className="k trail" /> Path taken
              </li>
              <li>
                <i className="k probe" /> Quickest way to the fire
              </li>
              <li>
                <i className="k evac" /> Evacuation point
              </li>
            </ul>
          </details>
          <div className="readout">
            {hc ? (
              <>
                <b>{cellRef(hc)}</b> {TERRAIN[hc.terrain].name}
                {hc.road ? ', road' : ''}
                {hc.fire === 'burning' ? `, burning (intensity ${hc.intensity})` : hc.fire === 'burnt' ? ', burnt' : ''}
                {hc.line ? ', containment line' : ''}
                {hc.wet > 0 ? `, wet (${hc.wet} turns)` : ''}
                {hc.asset ? `, ${hc.asset.name}${hc.asset.lost ? ' (impacted)' : ''}` : ''}
                {hc.water ? `, ${hc.water}` : ''}
                {fog && hover && !fog.now.has(hover) ? (hcSeen ? ` · last seen turn ${hcSeen.turn}` : ' · not seen') : ''}
                {unit ? ` · ${Math.round(dist(hc, unit) * game.grid.cellM)} m from ${unit.name}` : ''}
                {hoverTravel ? ` · ${field!.cost[hover!].toFixed(1)} min travel, arrive ${hoverTravel.clock}${hoverTravel.turn > game.turn ? ` (turn ${hoverTravel.turn})` : ''}` : ''}
              </>
            ) : (
              <>
                1 cell = {game.grid.cellM} m · 1 turn = {game.turnMin} min
                {blind && ` · blind, sight ${game.config.sightM} m`}
              </>
            )}
          </div>
          {(ask || rolled) && (
            <RollPop
              key={rollSeq}
              ask={ask}
              roll={rolled}
              onRoll={() => {
                if (!rollAsk) return
                order({ type: 'act', unitId: rollAsk.unitId, action: rollAsk.action, key: rollAsk.key })
                setPending(null)
              }}
              onCancel={() => setRollAsk(null)}
              onClose={() => setRollAt(null)}
            />
          )}
          {fly && !locked && <Flyover game={view} mapRef={mapRef} onDone={() => setFly(false)} />}
          {sitrep && game.bulletin && !locked && (
            <div className="sitrep" role="dialog" aria-label="Situation report">
              <small>
                Situation report · {game.bulletin.clock}
              </small>
              <h2>End of turn {game.bulletin.turn}</h2>
              <Sitrep bulletin={game.bulletin} blind={blind} />
              <button onClick={() => setSitrep(false)}>{game.phase === 'ended' ? 'Close' : `Begin turn ${game.turn}`}</button>
            </div>
          )}
          {game.lastCard && tool?.kind !== 'evac' && !(sitrep && game.bulletin) && (
            <div className="cardBanner">
              <small>Curly card</small>
              <h2>{game.lastCard.title}</h2>
              <p>{game.lastCard.text}</p>
              {game.lastCard.detail && <p className="detail">{game.lastCard.detail}</p>}
              {!locked && <button onClick={() => send({ type: 'dismiss' })}>Acknowledge</button>}
            </div>
          )}
        </div>

        <aside className="panel">
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'orders'} className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')}>
              Orders
            </button>
            <button role="tab" aria-selected={tab === 'situation'} className={tab === 'situation' ? 'on' : ''} onClick={() => setTab('situation')}>
              Situation
            </button>
            <button role="tab" aria-selected={tab === 'radio'} className={tab === 'radio' ? 'on' : ''} onClick={() => setTab('radio')}>
              Radio {game.radio.length > 0 && <small>{game.radio.length}</small>}
            </button>
            <button role="tab" hidden={blind} aria-selected={tab === 'timeline'} className={tab === 'timeline' ? 'on' : ''} onClick={() => setTab('timeline')}>
              Timeline <small>{rows.length}</small>
            </button>
            {admin && (
              <button role="tab" aria-selected={tab === 'master'} className={tab === 'master' ? 'on' : ''} onClick={() => setTab('master')}>
                Master
              </button>
            )}
          </div>

          {tourAt !== null && <TourCoach at={tourAt} game={p.game} next={tourNext} end={tourEnd} />}
          <div className="panelBody">
            {locked && (
              <div className="lookback">
                <span>
                  <b>Looking back at step {viewRow}</b> of {rows.length}. The map and this panel show that moment.
                </span>
                <button className="primary" onClick={() => setViewN(null)}>
                  Back to live
                </button>
              </div>
            )}

            {tab === 'orders' && (
              <>
                {game.lastRoll && (
                  <section className={`roll ${game.lastRoll.outcome}`}>
                    <div className="dice">
                      <Die n={game.lastRoll.dice[0]} />
                      <Die n={game.lastRoll.dice[1]} />
                    </div>
                    <div>
                      <b>
                        {OUTCOME[game.lastRoll.outcome]}: {game.lastRoll.total} against {game.lastRoll.tn}+
                      </b>
                      <p>
                        {game.lastRoll.unitName}, {game.lastRoll.action.toLowerCase()}
                        {game.lastRoll.mods.map((m) => `, ${m.label} ${m.value > 0 ? '+' : ''}${m.value}`).join('')}
                      </p>
                      <p>{game.lastRoll.result}</p>
                    </div>
                  </section>
                )}
                {teamsInOrder.map((t) => {
                  const acting = game.phase === 'teams' && t === team
                  return (
                    <section key={t.id} className={`teamBlock${acting ? ' acting' : ''}`} style={teamVar(t.color)}>
                      <h3>
                        <i className="swatch" style={{ background: t.color }} />
                        {t.name}
                        {acting && <em>acting now</em>}
                        {!hasArrived(game, t.id) && <em className="held">joins at turn {t.arriveTurn}</em>}
                        {t.players.length > 0 && <small>{t.players.join(', ')}</small>}
                      </h3>
                      <ul className="unitList">{game.units.filter((u) => u.teamId === t.id).map(unitCard)}</ul>
                    </section>
                  )
                })}
              </>
            )}

            {tab === 'situation' && (
              <>
                <section>
                  <h3>Right now</h3>
                  <button className="mapTour" disabled={locked || fly} onClick={() => setFly(true)}>
                    ▶ Play the map tour
                  </button>
                  {blind && <p className="note">Blind mode: you only know what your own units can see. Command holds the full picture, so ask over the radio.</p>}
                  <div className="tiles" hidden={blind}>
                    <div>
                      <b>{stats.burntHa.toFixed(0)}</b>
                      <span>ha burnt</span>
                    </div>
                    <div>
                      <b>{stats.burning}</b>
                      <span>cells burning</span>
                    </div>
                    <div>
                      <b>
                        {stats.assetsLost}/{stats.assetsTotal}
                      </b>
                      <span>assets impacted</span>
                    </div>
                    <div>
                      <b>{stats.unitsLost}</b>
                      <span>units lost</span>
                    </div>
                    <div>
                      <b>{game.stats.rescued}</b>
                      <span>brought to safety</span>
                    </div>
                    <div>
                      <b>{stats.waiting}</b>
                      <span>awaiting rescue</span>
                    </div>
                  </div>
                  {stats.aboard > 0 && !blind && (
                    <p className="note">
                      {stats.aboard} group{stats.aboard === 1 ? '' : 's'} of residents aboard units, not yet at an evacuation point.
                    </p>
                  )}
                  <p className="hint">
                    Evacuation points:{' '}
                    {evacs.length === 0
                      ? 'none set yet.'
                      : evacs.map((e, i) => (
                          <span key={e.key}>
                            {i > 0 && ', '}
                            <b>{e.name}</b> {e.ref}
                            {!e.open && ' (too close to the fire)'}
                          </span>
                        ))}
                  </p>
                  <p className="hint">
                    Wind from {compass(game.wind.dir)} at {game.wind.speed} km/h · fire danger {FDR[game.fdr].name}
                  </p>
                </section>
                {game.bulletin && (
                  <section>
                    <h3>
                      Last situation report <small>end of turn {game.bulletin.turn}</small>
                    </h3>
                    <Sitrep bulletin={game.bulletin} blind={blind} />
                  </section>
                )}
                {game.mission.objectives.length > 0 && (
                  <section>
                    <h3>Objectives</h3>
                    {game.mission.objectives.map((o, i) => (
                      <label key={i} className={`check${o.done ? ' done' : ''}`}>
                        <input type="checkbox" checked={o.done} disabled={!admin || locked} onChange={() => send({ type: 'objectiveToggle', index: i })} />
                        {o.text}
                      </label>
                    ))}
                    {!admin && <p className="hint">The scenario master ticks these off.</p>}
                  </section>
                )}
                <section>
                  <h3>How fast the fire is moving</h3>
                  <RosTable game={game} />
                </section>
                {game.mission.briefing && (
                  <section>
                    <h3>Briefing</h3>
                    <p className="briefingText">{game.mission.briefing}</p>
                  </section>
                )}
              </>
            )}

            {tab === 'radio' && (
              <section>
                <h3>Radio traffic</h3>
                <p className="hint">Each unit can send one message on its team's turn, to all teams or to command. Select a unit in Orders to transmit.</p>
                {game.radio.length === 0 ? (
                  <p className="note">No radio traffic yet.</p>
                ) : (
                  <ul className="radioLog">
                    {[...game.radio].reverse().map((m, i) => (
                      <li key={game.radio.length - i} style={teamVar(game.teams.find((t) => t.id === m.teamId)?.color)}>
                        <div>
                          <b>{m.unit}</b>
                          <em className={m.to}>{m.to === 'all' ? 'To all teams' : 'To command'}</em>
                        </div>
                        <p>{m.text}</p>
                        <small>
                          Turn {m.turn} · {m.clock} · from {m.ref}
                        </small>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {tab === 'timeline' && (
              <PlayTimeline game={p.game} steps={steps} rows={rows} viewN={viewN} setViewN={setViewN} admin={admin} revert={p.revert} branch={p.branch} setNote={p.setNote} trails={trails} setTrails={setTrails} />
            )}

            {tab === 'master' && admin && (
              <PlayMaster
                game={game}
                live={live}
                order={order}
                send={send}
                note={note}
                setNote={setNote}
                card={card}
                setCard={(c) => {
                  clear()
                  setCard(c)
                }}
                tool={tool}
                pick={pick}
                label={label}
                setLabel={setLabel}
                reset={p.reset}
                onExit={p.onExit}
              />
            )}
          </div>
        </aside>
      </div>
    </>
  )
}
