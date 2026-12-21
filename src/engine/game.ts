import { ACTIONS, CARDS, FDR, GUST, TEAM_COLORS, TERRAIN, UNIT_TYPES, defaultConfig, defaultMission, hasFuel, type UnitType } from './data'
import { DEMO_ASSETS, DEMO_LINKS, DEMO_ROADS, DEMO_TERRAIN, DEMO_WATER } from './demoData'
import { fireReport, nextReport, snapshot } from './report'
import { LINKS, RING1, cellHectares, cellRef, colRow, compass, dist, fromPoint, key, pos, type Hex, lineCells } from './hex'
import type { ActionId, Cell, Config, EquipmentCfg, Game, Grid, ImportData, Mission, Mod, Outcome, Team, Terrain, Unit, UnitTypeId } from './types'

export type Action =
  | { type: 'new' }
  | { type: 'demo' }
  | { type: 'grid'; grid: Partial<Grid> }
  | { type: 'settings'; turnMin?: number; variable?: boolean }
  | { type: 'paint'; key: string; terrain: Terrain }
  | { type: 'road'; key: string; on: boolean }
  | { type: 'waterPoint'; key: string; name: string | null }
  | { type: 'evac'; key: string; name: string | null }
  | { type: 'asset'; key: string; name: string | null }
  | { type: 'clear'; key: string }
  | { type: 'ignite'; key: string }
  | { type: 'import'; data: ImportData }
  | { type: 'radio'; unitId: string; to: 'all' | 'command'; text: string }
  | { type: 'addTeam'; name: string; arriveTurn?: number }
  | { type: 'teamArrive'; teamId: string; turn: number }
  | { type: 'removeTeam'; teamId: string }
  | { type: 'addUnit'; teamId: string; unitType: UnitTypeId; key: string }
  | { type: 'removeUnit'; unitId: string }
  | { type: 'wind'; dir: number; speed: number }
  | { type: 'fdr'; fdr: number }
  | { type: 'start' }
  | { type: 'move'; unitId: string; key: string }
  | { type: 'halt'; unitId: string }
  | { type: 'act'; unitId: string; action: ActionId; key: string }
  | { type: 'endTeam' }
  | { type: 'resolveFire' }
  | { type: 'card'; cardId: string; unitId?: string; key?: string; teamId?: string; text?: string }
  | { type: 'dismiss' }
  | { type: 'mission'; patch: Partial<Omit<Mission, 'objectives'>> }
  | { type: 'objectiveAdd'; text: string }
  | { type: 'objectiveRemove'; index: number }
  | { type: 'objectiveToggle'; index: number }
  | { type: 'config'; patch: Partial<Pick<Config, 'startMin' | 'maxTurns' | 'actionMin' | 'rosPct' | 'spotting' | 'blind' | 'sightM'>> }
  | { type: 'equipment'; id: UnitTypeId; patch: Partial<EquipmentCfg> }
  | { type: 'cardEnable'; cardId: string; on: boolean }
  | { type: 'renameTeam'; teamId: string; name: string }
  | { type: 'join'; teamId: string; name: string }
  | { type: 'leave'; teamId: string; name: string }
  | { type: 'publish' }
  | { type: 'unpublish' }
  | { type: 'end' }

export const DEFAULT_GRID: Grid = { lat: -36.4165, lng: 148.6215, cols: 44, rows: 32, cellM: 100 }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function rnd(g: Game) {
  let t = (g.seed = (g.seed + 0x6d2b79f5) | 0)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const d6 = (g: Game) => 1 + Math.floor(rnd(g) * 6)

export const hasArrived = (g: Game, teamId: string) => (g.teams.find((t) => t.id === teamId)?.arriveTurn ?? 1) <= Math.max(1, g.turn)

function log(g: Game, kind: Game['log'][number]['kind'], text: string) {
  g.log.push({ turn: g.turn, kind, text })
  if (g.log.length > 400) g.log.splice(0, g.log.length - 400)
}

function blank(q: number, r: number): Cell {
  return {
    q,
    r,
    terrain: 'grass',
    road: false,
    fire: 'none',
    intensity: 0,
    knock: 0,
    burnMin: 0,
    prog: null,
    line: false,
    wet: 0,
    blocked: 0,
    civilians: false,
    evac: null,
    asset: null,
    water: null,
  }
}

function buildCells(g: Game) {
  const old = g.cells
  g.cells = {}
  for (let row = 0; row < g.grid.rows; row++) {
    for (let col = 0; col < g.grid.cols; col++) {
      const q = col - Math.floor(row / 2)
      const k = key(q, row)
      g.cells[k] = old[k] ?? blank(q, row)
    }
  }
  g.units = g.units.filter((u) => g.cells[key(u.q, u.r)])
}

export function createGame(seed = Date.now() & 0x7fffffff, grid: Grid = DEFAULT_GRID): Game {
  const g: Game = {
    version: 2,
    mission: defaultMission(),
    config: defaultConfig(),
    phase: 'setup',
    turn: 1,
    turnMin: 10,
    variable: true,
    activeTeam: -1,
    wind: { dir: 315, speed: 20 },
    fdr: 1,
    grid: { ...grid },
    cells: {},
    units: [],
    teams: [],
    log: [],
    radio: [],
    intel: {},
    seed,
    lastRoll: null,
    lastCard: null,
    bulletin: null,
    dealt: [],
    effects: { hydrantsOut: 0, airGrounded: 0, comms: {} },
    stats: { rescued: 0, casualties: 0 },
    nextId: 1,
  }
  buildCells(g)
  return g
}

const typeCache = new WeakMap<object, Partial<Record<UnitTypeId, UnitType>>>()

export function typeOf(g: Game, id: UnitTypeId): UnitType {
  let cache = typeCache.get(g.config.equipment)
  if (!cache) typeCache.set(g.config.equipment, (cache = {}))
  let t = cache[id]
  if (!t) {
    const base = UNIT_TYPES[id]
    const e = g.config.equipment[id]
    const speed: UnitType['speed'] = {}
    for (const k of Object.keys(base.speed) as (keyof UnitType['speed'])[]) speed[k] = (base.speed[k]! * e.speedPct) / 100
    t = cache[id] = { ...base, water: base.water > 0 ? e.water : 0, actions: e.actions, speed }
  }
  return t
}

export function headRos(g: Game, terrain: Terrain) {
  const t = TERRAIN[terrain]
  return (t.ros0 * (1 + g.wind.speed * t.windK) * FDR[g.fdr].mult * g.config.rosPct) / 100
}

export function rosToward(g: Game, terrain: Terrain, brg: number) {
  const t = TERRAIN[terrain]
  if (!t.ros0) return 0
  const head = headRos(g, terrain)
  const back = (t.ros0 * FDR[g.fdr].mult * g.config.rosPct) / 100 / (1 + g.wind.speed / 20)
  const diff = ((brg - (g.wind.dir + 180)) * Math.PI) / 180
  return back + (head - back) * Math.pow((1 + Math.cos(diff)) / 2, 1 + g.wind.speed / 15)
}

const spreadable = (c: Cell) => c.fire === 'none' && hasFuel(c.terrain) && !c.line

const carries = (c: Cell | undefined) => !!c && hasFuel(c.terrain) && !(c.fire === 'none' && c.line)

function eachLink(g: Game, b: Cell, knock: number, fn: (n: Cell, rate: number, ros: number, i: number) => void) {
  for (let i = 0; i < LINKS.length; i++) {
    const l = LINKS[i]
    const n = g.cells[key(b.q + l.dq, b.r + l.dr)]
    if (!n || !spreadable(n)) continue
    if (l.via.length && !l.via.some(([vq, vr]) => carries(g.cells[key(b.q + vq, b.r + vr)]))) continue
    const ros = rosToward(g, n.terrain, l.brg) * (n.wet > 0 ? 0.3 : 1) * Math.pow(0.5, knock)
    fn(n, ros / (l.d * g.grid.cellM), ros, i)
  }
}

function derived(g: Game, b: Cell) {
  let max = 0
  eachLink(g, b, 0, (_n, _rate, ros) => {
    if (ros > max) max = ros
  })
  const score = max * TERRAIN[b.terrain].load
  return score >= 20 ? 3 : score >= 6 ? 2 : 1
}

function recalc(g: Game) {
  for (const c of Object.values(g.cells)) {
    if (c.fire === 'burning') c.intensity = Math.max(1, derived(g, c) - c.knock)
  }
}

function ignite(g: Game, c: Cell) {
  c.fire = 'burning'
  c.intensity = 1
  c.knock = 0
  c.burnMin = 0
  c.prog = null
  c.line = false
  c.wet = 0
  if (c.asset && !c.asset.lost) {
    c.asset.lost = true
    log(g, 'fire', `${c.asset.name} (${cellRef(c)}) has been impacted by fire`)
  }
  if (c.civilians) {
    c.civilians = false
    g.stats.casualties++
    log(g, 'fire', `Fire has reached the residents sheltering at ${cellRef(c)}`)
  }
  for (const u of g.units) {
    if (u.status === 'ok' && u.q === c.q && u.r === c.r && typeOf(g, u.type).domain === 'ground' && hasArrived(g, u.teamId)) burnover(g, u)
  }
}

function burnover(g: Game, u: Unit) {
  const t = typeOf(g, u.type)
  const start = g.cells[key(u.q, u.r)]
  const seen = new Set<Cell>([start])
  let frontier = [start]
  let last: Cell | null = null
  let safe: Cell | null = null
  for (let depth = 0; depth < 5 && frontier.length && !safe; depth++) {
    const next: Cell[] = []
    for (const c of frontier) {
      for (const [dq, dr] of RING1) {
        const n = g.cells[key(c.q + dq, c.r + dr)]
        if (!n || seen.has(n) || n.fire === 'burning' || n.blocked > 0 || t.speed[n.terrain] === undefined) continue
        seen.add(n)
        next.push(n)
        last = n
        const clear = n.fire === 'burnt' || !RING1.some(([eq, er]) => g.cells[key(n.q + eq, n.r + er)]?.fire === 'burning')
        if (clear && !safe) safe = n
      }
    }
    frontier = next
  }
  const to = safe ?? last
  if (!to) {
    u.status = 'lost'
    log(g, 'fire', `BURNOVER: ${u.name} is overrun with no escape route and is out of the exercise`)
    if (u.aboard > 0) {
      g.stats.casualties += u.aboard
      u.aboard = 0
      log(g, 'fire', `The residents aboard ${u.name} did not reach safety`)
    }
    return
  }
  u.q = to.q
  u.r = to.r
  u.trail.push(key(to.q, to.r))
  u.route = []
  u.carry = 0
  if (u.disabled < 2) log(g, 'fire', `BURNOVER: ${u.name} is forced to withdraw to ${cellRef(to)} and is out of action next turn`)
  u.disabled = 2
}

export function isActive(g: Game, u: Unit) {
  if (g.phase !== 'teams' || u.status !== 'ok' || u.disabled > 0) return false
  if (g.teams[g.activeTeam]?.id !== u.teamId || !hasArrived(g, u.teamId)) return false
  return !(typeOf(g, u.type).domain === 'air' && g.effects.airGrounded > 0)
}

export function canRadio(g: Game, u: Unit) {
  return g.phase === 'teams' && u.status === 'ok' && !u.radioed && g.teams[g.activeTeam]?.id === u.teamId && hasArrived(g, u.teamId) && !g.effects.comms[u.teamId]
}

export function roadLinked(a: Cell, b: Cell) {
  if (!a.road || !b.road) return false
  if (a.links === undefined || b.links === undefined) return true
  const i = RING1.findIndex(([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r)
  return i >= 0 && (a.links & (1 << i)) !== 0
}

function enterMinutes(g: Game, u: Unit, from: Hex, n: Cell): number | null {
  const t = typeOf(g, u.type)
  if (t.domain !== 'air') {
    if (n.fire === 'burning') return null
    if (t.domain === 'ground' && n.blocked > 0) return null
  }
  const here = g.cells[key(from.q, from.r)]
  const kmh = t.domain === 'ground' && here && roadLinked(here, n) ? t.speed.road : t.speed[n.terrain]
  if (!kmh) return null
  return g.grid.cellM / ((kmh * 1000) / 60)
}

export interface Field {
  cost: Record<string, number>
  prev: Record<string, string>
}

export function travelField(g: Game, u: Unit, limit = Infinity, anytime = false): Field {
  const cost: Record<string, number> = {}
  const prev: Record<string, string> = {}
  if (!anytime && !isActive(g, u)) return { cost, prev }
  const start = key(u.q, u.r)
  const best: Record<string, number> = { [start]: 0 }
  const open = [start]
  while (open.length) {
    let bi = 0
    for (let n = 1; n < open.length; n++) if (best[open[n]] < best[open[bi]]) bi = n
    const cur = open.splice(bi, 1)[0]
    const c = g.cells[cur]
    for (const [dq, dr] of RING1) {
      const k = key(c.q + dq, c.r + dr)
      const n = g.cells[k]
      if (!n || k === start) continue
      const step = enterMinutes(g, u, c, n)
      if (step === null) continue
      const total = best[cur] + step
      if (total > limit + 1e-9) continue
      if (best[k] === undefined || total < best[k] - 1e-9) {
        if (best[k] === undefined) open.push(k)
        best[k] = total
        cost[k] = total
        prev[k] = cur
      }
    }
  }
  return { cost, prev }
}

export const reachable = (g: Game, u: Unit) => travelField(g, u, u.mp).cost

export function pathTo(f: Field, start: string, dest: string): string[] | null {
  if (f.cost[dest] === undefined) return null
  const out: string[] = []
  for (let k = dest; k !== start; k = f.prev[k]) {
    if (!k) return null
    out.unshift(k)
  }
  return out
}

export function routeMinutes(g: Game, u: Unit) {
  let total = -u.carry
  let at: Hex = u
  for (const k of u.route) {
    total += enterMinutes(g, u, at, g.cells[k]) ?? 0
    at = g.cells[k]
  }
  return Math.max(0, total)
}

export function clockAt(g: Game, offsetMin = 0) {
  const m = Math.round(g.config.startMin + (g.turn - 1) * g.turnMin + offsetMin)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`
}

export function arrival(g: Game, u: Unit, minutes: number) {
  const offset = g.turnMin - u.mp + minutes
  return { offset, clock: clockAt(g, offset), turn: g.turn + Math.max(0, Math.ceil(offset / g.turnMin - 1e-9) - 1) }
}

function advance(g: Game, u: Unit) {
  let budget = u.mp + u.carry
  while (u.route.length) {
    const n = g.cells[u.route[0]]
    const step = n ? enterMinutes(g, u, u, n) : null
    if (step === null) {
      log(g, 'action', `${u.name}: route blocked at ${n ? cellRef(n) : 'the map edge'}, holding at ${cellRef(u)}`)
      u.route = []
      budget = Math.min(budget, u.mp)
      break
    }
    if (step > budget + 1e-9) break
    budget -= step
    u.q = n.q
    u.r = n.r
    u.trail.push(key(n.q, n.r))
    u.route.shift()
  }
  if (u.route.length) {
    u.carry = budget
    u.mp = 0
  } else {
    u.carry = 0
    u.mp = Math.min(budget, g.turnMin)
  }
}

function near(g: Game, u: Hex) {
  const cells = [g.cells[key(u.q, u.r)]]
  for (const [dq, dr] of RING1) {
    const n = g.cells[key(u.q + dq, u.r + dr)]
    if (n) cells.push(n)
  }
  return cells
}

export function refillSource(g: Game, u: Unit, at: Hex): string | null {
  const cells = near(g, at)
  const point = cells.find((c) => c.water)
  if (point?.water) return point.water
  if (cells.some((c) => c.terrain === 'water')) return 'Open water'
  return typeOf(g, u.type).domain === 'ground' && cells[0].terrain === 'urban' && g.effects.hydrantsOut === 0 ? 'Town hydrant' : null
}

const canRefill = (g: Game, u: Unit) => refillSource(g, u, u) !== null

export function nearestRefill(g: Game, u: Unit): { key: string; minutes: number; source: string } | null {
  const here = refillSource(g, u, u)
  if (here) return { key: key(u.q, u.r), minutes: 0, source: here }
  const f = travelField(g, u, Infinity, true)
  let best: { key: string; minutes: number; source: string } | null = null
  for (const k in f.cost) {
    if (best && f.cost[k] >= best.minutes) continue
    const source = refillSource(g, u, g.cells[k])
    if (source) best = { key: k, minutes: f.cost[k], source }
  }
  return best
}

const SAFE_CELLS = 3

export function safePlace(g: Game, at: Hex, burning?: Cell[]): string | null {
  const fires = burning ?? Object.values(g.cells).filter((c) => c.fire === 'burning')
  if (fires.some((f) => dist(f, at) <= SAFE_CELLS)) return null
  return near(g, at).find((c) => c.evac)?.evac ?? null
}

export function evacPoints(g: Game) {
  const fires = Object.values(g.cells).filter((c) => c.fire === 'burning')
  return Object.values(g.cells)
    .filter((c) => c.evac)
    .map((c) => ({ key: key(c.q, c.r), ref: cellRef(c), name: c.evac!, open: !fires.some((f) => dist(f, c) <= SAFE_CELLS) }))
}

export function nearestSafe(g: Game, u: Unit): { key: string; minutes: number; place: string } | null {
  const fires = Object.values(g.cells).filter((c) => c.fire === 'burning')
  const here = safePlace(g, u, fires)
  if (here) return { key: key(u.q, u.r), minutes: 0, place: here }
  const f = travelField(g, u, Infinity, true)
  let best: { key: string; minutes: number; place: string } | null = null
  for (const k in f.cost) {
    if (best && f.cost[k] >= best.minutes) continue
    const place = safePlace(g, g.cells[k], fires)
    if (place) best = { key: k, minutes: f.cost[k], place }
  }
  return best
}

const isAnchor = (c: Cell) => c.line || c.road || c.fire === 'burnt' || !hasFuel(c.terrain) || c.terrain === 'urban'

export function targets(g: Game, u: Unit, a: ActionId): string[] {
  const t = typeOf(g, u.type)
  if (!isActive(g, u) || u.actions <= 0 || u.mp + 1e-9 < g.config.actionMin || !t.can.includes(a)) return []
  if ((a === 'attack' || a === 'wet') && t.water > 0 && u.water <= 0) return []
  const here = g.cells[key(u.q, u.r)]
  if (a === 'refill') return u.water < t.water && canRefill(g, u) ? [key(u.q, u.r)] : []
  if (a === 'dropoff') return u.aboard > 0 && safePlace(g, u) ? [key(u.q, u.r)] : []
  if (a === 'surveil') return g.config.blind ? [key(u.q, u.r)] : []
  if (a === 'rescue' && u.aboard > 0) return []
  if (a === 'backburn' && !isAnchor(here)) return []
  const range = a === 'attack' || a === 'wet' ? t.range : 1
  const out: string[] = []
  for (let dq = -range; dq <= range; dq++) {
    for (let dr = Math.max(-range, -dq - range); dr <= Math.min(range, -dq + range); dr++) {
      const c = g.cells[key(u.q + dq, u.r + dr)]
      if (!c) continue
      const ok =
        a === 'attack'
          ? c.fire === 'burning'
          : a === 'wet'
            ? c.fire === 'none' && hasFuel(c.terrain) && c.wet === 0
            : a === 'line'
              ? c.fire === 'none' && !c.line && (c.terrain === 'grass' || c.terrain === 'scrub' || c.terrain === 'forest')
              : a === 'backburn'
                ? c !== here && spreadable(c) && c.terrain !== 'urban' && !c.asset && !c.civilians
                : c.civilians
      if (ok) out.push(key(c.q, c.r))
    }
  }
  return out
}

export function odds(tn: number, mod: number) {
  let n = 0
  for (let a = 1; a <= 6; a++) {
    for (let b = 1; b <= 6; b++) {
      const s = a + b
      if (s === 12 || (s !== 2 && s + mod >= tn)) n++
    }
  }
  return n / 36
}

function support(g: Game, u: Unit, c: Cell) {
  if (g.effects.comms[u.teamId]) return 0
  let n = 0
  for (const o of g.units) {
    if (o.id === u.id || o.status !== 'ok' || o.disabled > 0 || g.effects.comms[o.teamId]) continue
    const t = typeOf(g, o.type)
    if (t.can.includes('attack') && dist(o, c) <= t.range) n++
  }
  return Math.min(n, 2)
}

export function rollSpec(g: Game, u: Unit, a: ActionId, k: string): { tn: number; mods: Mod[]; chance: number } {
  const t = typeOf(g, u.type)
  const c = g.cells[k]
  const mods: Mod[] = []
  const add = (label: string, value: number) => {
    if (value) mods.push({ label, value })
  }
  let tn = 0
  add(t.name, t.bonus[a] ?? 0)
  if (u.fatigue > 0) add('Fatigue', -1)
  if (a === 'attack') {
    tn = 4 + 2 * c.intensity
    add('Supporting units', support(g, u, c))
    if (g.wind.speed >= 40) add('Strong wind', -1)
    if (g.fdr === 3) add('Catastrophic conditions', -1)
  } else if (a === 'wet') {
    tn = 4
  } else if (a === 'line') {
    tn = c.terrain === 'forest' ? 8 : c.terrain === 'scrub' ? 7 : 5
    if (c.road) add('Road edge', 2)
  } else if (a === 'backburn') {
    tn = 7
    add('Wind', g.wind.speed >= 40 ? -2 : g.wind.speed >= 25 ? -1 : 0)
    add(`${FDR[g.fdr].name} conditions`, g.fdr >= 2 ? 1 - g.fdr : 0)
  } else if (a === 'rescue') {
    tn = 6
  } else if (a === 'surveil') {
    tn = 5
    if (t.domain === 'air') add('View from the air', 2)
    if (c.terrain === 'forest' && t.domain !== 'air') add('Among trees', -1)
  }
  const mod = mods.reduce((s, m) => s + m.value, 0)
  return { tn, mods, chance: a === 'refill' || a === 'dropoff' ? 1 : odds(tn, mod) }
}

function act(g: Game, unitId: string, action: ActionId, k: string): boolean {
  const u = g.units.find((x) => x.id === unitId)
  if (!u || !targets(g, u, action).includes(k)) return false
  const t = typeOf(g, u.type)
  const c = g.cells[k]
  const ref = cellRef(c)
  u.actions--
  u.mp = Math.max(0, u.mp - g.config.actionMin)
  if (action === 'refill') {
    u.water = t.water
    g.lastRoll = null
    log(g, 'action', `${u.name} refilled at ${ref}`)
    return true
  }
  if (action === 'dropoff') {
    const place = safePlace(g, u)
    g.stats.rescued += u.aboard
    u.aboard = 0
    g.lastRoll = null
    log(g, 'action', `${u.name} delivered residents to safety at ${place} (${ref})`)
    return true
  }
  const spec = rollSpec(g, u, action, k)
  let seen: ReturnType<typeof look> | null = null
  if ((action === 'attack' || action === 'wet') && t.water > 0) u.water--
  const d1 = d6(g)
  const d2 = d6(g)
  const mod = spec.mods.reduce((s, m) => s + m.value, 0)
  const total = d1 + d2 + mod
  const outcome: Outcome =
    d1 + d2 === 2 ? 'fumble' : d1 + d2 === 12 || total >= spec.tn + 4 ? 'crit' : total >= spec.tn ? 'success' : 'fail'
  const ok = outcome === 'crit' || outcome === 'success'
  let result = ''
  if (action === 'attack') {
    if (ok) {
      c.knock += outcome === 'crit' ? 2 : 1
      if (derived(g, c) - c.knock <= 0) {
        c.fire = 'burnt'
        c.intensity = 0
        c.knock = 0
        c.prog = null
        result = `fire at ${ref} extinguished`
      } else {
        result = `fire at ${ref} knocked down`
      }
    } else if (outcome === 'fumble') {
      u.actions = 0
      if (t.water > 0) u.water = 0
      result = t.water > 0 ? 'mishap, water lost and no further actions this turn' : 'mishap, no further actions this turn'
    } else {
      result = `no effect on the fire at ${ref}`
    }
  } else if (action === 'wet') {
    if (ok) c.wet = 3
    result = ok ? `${ref} wet down for 3 turns` : `${ref} not adequately covered`
  } else if (action === 'line') {
    if (ok) c.line = true
    result = ok ? `containment line built at ${ref}` : `line at ${ref} not completed`
  } else if (action === 'backburn') {
    if (ok) {
      c.fire = 'burnt'
      result = `${ref} burnt out`
    } else if (outcome === 'fumble' || total <= spec.tn - 3) {
      ignite(g, c)
      result = `backburn at ${ref} escaped`
    } else {
      result = `backburn at ${ref} did not take`
    }
  } else if (action === 'rescue') {
    if (ok) {
      c.civilians = false
      u.aboard++
    }
    result = ok ? `residents at ${ref} are aboard and must be taken to an evacuation point` : `could not reach the residents at ${ref}`
  } else if (action === 'surveil') {
    if (outcome === 'fumble') {
      result = 'no clear view, nothing new learnt'
    } else {
      const air = t.domain === 'air'
      const range = Math.round(surveyCells(g, u) * (outcome === 'crit' ? 1.5 : outcome === 'fail' ? 0.5 : 1))
      seen = look(g, u, range, (air ? SMOKE_AIR : SMOKE_GROUND) + (outcome === 'crit' ? 1 : 0))
      const fire = seen.fire ? `fire seen in ${seen.fire} cell${seen.fire === 1 ? '' : 's'}` : 'no fire seen'
      const view = outcome === 'fail' ? 'poor view, ' : outcome === 'crit' ? 'excellent view, ' : ''
      result = `${view}surveyed ${range * g.grid.cellM} m around ${ref}: ${fire}${seen.hidden ? ', smoke hides whatever lies beyond the near edge' : ''}`
    }
  }
  const sign = mod ? (mod > 0 ? ` +${mod}` : ` ${mod}`) : ''
  g.lastRoll = { unitName: u.name, action: ACTIONS[action], dice: [d1, d2], mods: spec.mods, tn: spec.tn, total, outcome, result }
  log(g, 'action', `${u.name}, ${ACTIONS[action]}: rolled ${d1}+${d2}${sign} = ${total} against ${spec.tn}+, ${result}`)
  return true
}

function advanceTeam(g: Game, from: number) {
  for (let i = from; i < g.teams.length; i++) {
    if (hasArrived(g, g.teams[i].id) && g.units.some((u) => u.teamId === g.teams[i].id && u.status === 'ok')) {
      g.activeTeam = i
      g.phase = 'teams'
      return
    }
  }
  g.activeTeam = -1
  g.phase = 'fire'
}

function resetUnits(g: Game) {
  for (const u of g.units) {
    const t = typeOf(g, u.type)
    u.mp = g.turnMin
    u.actions = t.actions
    u.radioed = false
    if (g.phase === 'setup' || g.phase === 'lobby') u.water = t.water
  }
}

function nextTurn(g: Game) {
  g.turn++
  if (g.config.maxTurns > 0 && g.turn > g.config.maxTurns) {
    g.turn = g.config.maxTurns
    g.phase = 'ended'
    g.activeTeam = -1
    log(g, 'system', 'Turn limit reached. Scenario ended.')
    return
  }
  if (g.effects.hydrantsOut > 0) g.effects.hydrantsOut--
  if (g.effects.airGrounded > 0) g.effects.airGrounded--
  for (const id of Object.keys(g.effects.comms)) {
    if (--g.effects.comms[id] <= 0) delete g.effects.comms[id]
  }
  for (const u of g.units) {
    if (u.disabled > 0) u.disabled--
    if (u.fatigue > 0) u.fatigue--
  }
  for (const t of g.teams) if (t.arriveTurn === g.turn && t.arriveTurn > 1) log(g, 'system', `${t.name} has arrived on the fireground`)
  resetUnits(g)
  advanceTeam(g, 0)
}

function resolveFire(g: Game) {
  const before = snapshot(g)
  let mult = 1
  if (g.variable) {
    const a = d6(g)
    const b = d6(g)
    mult = GUST[a + b]
    log(g, 'fire', `Fire behaviour roll ${a}+${b}: rate of spread ×${mult}`)
  }
  for (const c of Object.values(g.cells)) {
    if (!c.line || c.fire !== 'none') continue
    let hot = 0
    for (const [dq, dr] of RING1) {
      const n = g.cells[key(c.q + dq, c.r + dr)]
      if (n && n.fire === 'burning' && n.intensity > hot) hot = n.intensity
    }
    const p = (hot === 3 ? 0.25 : hot === 2 ? 0.1 : 0) * (g.wind.speed >= 40 ? 1.5 : 1)
    if (p > 0 && rnd(g) < p) {
      c.line = false
      log(g, 'fire', `Containment line breached at ${cellRef(c)}`)
    }
  }
  const start = Object.values(g.cells).filter((c) => c.fire === 'burning')
  const burning = [...start]
  let fresh = 0
  let remaining = g.turnMin
  for (let guard = 0; guard < 20000 && remaining > 1e-9; guard++) {
    const live: [Cell, Cell, number, number][] = []
    let dt = remaining
    for (const b of burning) {
      if (b.fire !== 'burning') continue
      const prog = (b.prog ??= new Array(LINKS.length).fill(0))
      eachLink(g, b, b.knock, (n, rate, _ros, i) => {
        const r = rate * mult
        live.push([b, n, i, r])
        dt = Math.min(dt, Math.max(0, (1 - prog[i]) / r))
      })
    }
    if (!live.length) break
    for (const [b, , i, r] of live) b.prog![i] += r * dt
    remaining -= dt
    for (const [b, n, i] of live) {
      if (n.fire === 'none' && b.prog![i] >= 1 - 1e-9) {
        ignite(g, n)
        burning.push(n)
        fresh++
      }
    }
  }
  const spots: string[] = []
  if (g.config.spotting && g.wind.speed >= 30) {
    const a = ((g.wind.dir + 180) * Math.PI) / 180
    for (const b of start) {
      if (b.fire !== 'burning' || b.intensity < 2) continue
      if (rnd(g) >= 0.0015 * g.turnMin * (g.wind.speed / 30) * FDR[g.fdr].mult) continue
      const d = (150 + rnd(g) * g.wind.speed * 10) / g.grid.cellM
      const p = pos(b.q, b.r)
      const [sq, sr] = fromPoint(p.x + Math.sin(a) * d, p.y + Math.cos(a) * d)
      const s = g.cells[key(sq, sr)]
      if (s && s.fire === 'none' && hasFuel(s.terrain) && s.wet === 0) {
        ignite(g, s)
        spots.push(cellRef(s))
      }
    }
  }
  for (const b of start) {
    if (b.fire !== 'burning') continue
    b.burnMin += g.turnMin
    if (b.knock > 0) b.knock--
    if (b.burnMin < TERRAIN[b.terrain].burnMin) continue
    const edge = RING1.some(([dq, dr]) => {
      const n = g.cells[key(b.q + dq, b.r + dr)]
      return !!n && spreadable(n)
    })
    if (!edge) {
      b.fire = 'burnt'
      b.intensity = 0
      b.prog = null
    }
  }
  for (const c of Object.values(g.cells)) {
    if (c.wet > 0) c.wet--
    if (c.blocked > 0) c.blocked--
  }
  const active = Object.values(g.cells).filter((c) => c.fire === 'burning').length
  log(
    g,
    'fire',
    `Fire spread into ${fresh} new cell${fresh === 1 ? '' : 's'}${spots.length ? `, spot fires at ${spots.join(', ')}` : ''}. ${
      active ? `${active} cells burning` : 'No active fire remains'
    }.`,
  )
  const sections = fireReport(g, before, mult, spots)
  const clock = clockAt(g, g.turnMin)
  g.dealt = []
  nextTurn(g)
  g.bulletin = { turn: before.turn, clock, sections: [...sections, nextReport(g, clock)] }
}

function playCard(g: Game, a: Extract<Action, { type: 'card' }>): boolean {
  if (g.phase !== 'teams' && g.phase !== 'fire') return false
  const def = CARDS.find((c) => c.id === a.cardId)
  if (!def || g.config.cards[def.id] === false) return false
  const u = a.unitId ? g.units.find((x) => x.id === a.unitId) : undefined
  const c = a.key ? g.cells[a.key] : undefined
  const team = a.teamId ? g.teams.find((x) => x.id === a.teamId) : undefined
  if ((def.target === 'unit' && !u) || (def.target === 'cell' && !c) || (def.target === 'team' && !team)) return false
  let detail = ''
  const windNow = () => `Wind now ${compass(g.wind.dir)} at ${g.wind.speed} km/h`
  switch (def.id) {
    case 'windchange':
      g.wind.dir = (g.wind.dir + 270) % 360
      g.wind.speed += 15
      detail = windNow()
      break
    case 'backs45':
      g.wind.dir = (g.wind.dir + 315) % 360
      detail = windNow()
      break
    case 'veers45':
      g.wind.dir = (g.wind.dir + 45) % 360
      detail = windNow()
      break
    case 'gusts':
      g.wind.speed += 20
      detail = windNow()
      break
    case 'lull':
      g.wind.speed = Math.max(0, g.wind.speed - 15)
      detail = windNow()
      break
    case 'fdrup':
      g.fdr = Math.min(3, g.fdr + 1)
      detail = `Fire danger now ${FDR[g.fdr].name}`
      break
    case 'rain':
      g.fdr = Math.max(0, g.fdr - 1)
      for (const b of Object.values(g.cells)) if (b.fire === 'burning') b.knock++
      detail = `Fire danger now ${FDR[g.fdr].name}`
      break
    case 'spot':
      if (c!.fire !== 'none' || !hasFuel(c!.terrain)) return false
      ignite(g, c!)
      detail = `New fire at ${cellRef(c!)}`
      break
    case 'powerline':
      c!.blocked = 2
      if (c!.fire === 'none' && hasFuel(c!.terrain)) ignite(g, c!)
      detail = `Fire and blocked access at ${cellRef(c!)}`
      break
    case 'treedown':
      c!.blocked = 3
      detail = `Access blocked at ${cellRef(c!)}`
      break
    case 'civilians':
      if (c!.fire === 'burning' || c!.terrain === 'water') return false
      c!.civilians = true
      detail = `Residents sheltering at ${cellRef(c!)}`
      break
    case 'breakdown':
      u!.disabled = 2
      detail = u!.name
      break
    case 'pump':
      u!.water = 0
      detail = u!.name
      break
    case 'fatigue':
      u!.fatigue = 3
      detail = u!.name
      break
    case 'vip':
      u!.disabled = 1
      detail = u!.name
      break
    case 'comms':
      g.effects.comms[team!.id] = 2
      detail = team!.name
      break
    case 'hydrants':
      g.effects.hydrantsOut = 3
      break
    case 'grounded':
      g.effects.airGrounded = 2
      break
    case 'custom':
      if (!a.text?.trim()) return false
      break
  }
  const text = def.id === 'custom' ? a.text!.trim() : def.text
  g.lastCard = { title: def.title, text, detail }
  g.dealt.push(`${def.title}: ${def.id === 'custom' ? text : detail || def.text}`)
  log(g, 'card', `CURLY CARD, ${def.title}: ${def.id === 'custom' ? text : detail || def.text}`)
  return true
}

function addTeam(g: Game, name: string, arriveTurn = 1): Team {
  const team: Team = { id: `t${g.nextId++}`, name, color: TEAM_COLORS[g.teams.length % TEAM_COLORS.length], players: [], arriveTurn: clamp(Math.round(arriveTurn) || 1, 1, 999) }
  g.teams.push(team)
  return team
}

function addUnit(g: Game, teamId: string, type: UnitTypeId, k: string): boolean {
  const team = g.teams.find((t) => t.id === teamId)
  const c = g.cells[k]
  const t = typeOf(g, type)
  if (!team || !c || !t) return false
  if (g.phase === 'setup') {
    const e = g.config.equipment[type]
    if (!e.enabled || g.units.filter((u) => u.type === type).length >= e.count) return false
  }
  if (t.domain !== 'air' && (c.fire === 'burning' || t.speed[c.terrain] === undefined)) return false
  const n = g.units.filter((u) => u.teamId === teamId && u.type === type).length + 1
  g.units.push({
    id: `u${g.nextId++}`,
    name: `${team.name} ${t.name} ${n}`,
    type,
    teamId,
    q: c.q,
    r: c.r,
    mp: g.phase === 'setup' ? g.turnMin : 0,
    actions: g.phase === 'setup' ? t.actions : 0,
    water: t.water,
    status: 'ok',
    disabled: 0,
    fatigue: 0,
    route: [],
    carry: 0,
    trail: [k],
    radioed: false,
    aboard: 0,
  })
  return true
}

function apply(g: Game, a: Action): boolean {
  switch (a.type) {
    case 'grid':
      Object.assign(g.grid, a.grid)
      g.grid.cols = clamp(Math.round(g.grid.cols) || 0, 5, 90)
      g.grid.rows = clamp(Math.round(g.grid.rows) || 0, 5, 70)
      g.grid.cellM = clamp(Math.round(g.grid.cellM) || 0, 20, 1000)
      buildCells(g)
      return true
    case 'settings':
      if (a.turnMin !== undefined) g.turnMin = clamp(Math.round(a.turnMin) || 0, 1, 60)
      if (a.variable !== undefined) g.variable = a.variable
      if (g.phase === 'setup') resetUnits(g)
      return true
    case 'paint': {
      const c = g.cells[a.key]
      if (!c || c.terrain === a.terrain) return false
      c.terrain = a.terrain
      if (!hasFuel(a.terrain)) {
        c.fire = 'none'
        c.prog = null
        c.intensity = 0
        c.line = false
      }
      return true
    }
    case 'road': {
      const c = g.cells[a.key]
      if (!c || c.road === a.on) return false
      c.road = a.on
      delete c.links
      return true
    }
    case 'evac': {
      const c = g.cells[a.key]
      if (!c) return false
      const live = g.phase === 'teams' || g.phase === 'fire'
      if (a.name === null || (a.name.trim() === '' && c.evac)) {
        if (!c.evac) return false
        if (live) log(g, 'system', `Evacuation point ${c.evac} (${cellRef(c)}) closed`)
        c.evac = null
        return true
      }
      const name = a.name.trim() || c.asset?.name || 'Evacuation point'
      if (c.evac === name) return false
      c.evac = name
      if (live) log(g, 'system', `Evacuation point opened at ${name} (${cellRef(c)})`)
      return true
    }
    case 'waterPoint': {
      const c = g.cells[a.key]
      if (!c) return false
      c.water = a.name
      return true
    }
    case 'asset': {
      const c = g.cells[a.key]
      if (!c) return false
      c.asset = a.name ? { name: a.name, lost: false } : null
      return true
    }
    case 'clear': {
      const c = g.cells[a.key]
      if (!c) return false
      Object.assign(c, { ...blank(c.q, c.r), terrain: c.terrain })
      return true
    }
    case 'ignite': {
      const c = g.cells[a.key]
      if (!c) return false
      if (c.fire === 'burning' && g.phase === 'setup') {
        c.fire = 'none'
        c.prog = null
        c.intensity = 0
        if (c.asset) c.asset.lost = false
        return true
      }
      if (c.fire !== 'none' || !hasFuel(c.terrain)) return false
      ignite(g, c)
      if (g.phase !== 'setup') log(g, 'system', `New ignition at ${cellRef(c)}`)
      return true
    }
    case 'import':
      for (const c of Object.values(g.cells)) {
        c.road = false
        delete c.links
        c.terrain = 'grass'
      }
      for (const [k, t] of Object.entries(a.data.terrain)) if (g.cells[k]) g.cells[k].terrain = t
      for (const k of a.data.roads) {
        if (!g.cells[k]) continue
        g.cells[k].road = true
        if (a.data.links) g.cells[k].links = a.data.links[k] ?? 0
      }
      for (const [k, name] of Object.entries(a.data.assets)) if (g.cells[k]) g.cells[k].asset = { name, lost: false }
      for (const [k, name] of Object.entries(a.data.water)) if (g.cells[k]) g.cells[k].water = name
      for (const c of Object.values(g.cells)) {
        if (c.fire === 'none' || hasFuel(c.terrain)) continue
        c.fire = 'none'
        c.intensity = 0
        c.prog = null
      }
      for (const u of g.units) {
        const t = typeOf(g, u.type)
        if (t.domain === 'air' || t.speed[g.cells[key(u.q, u.r)].terrain] !== undefined) continue
        let best: Cell | null = null
        for (const c of Object.values(g.cells)) {
          if (t.speed[c.terrain] === undefined || c.fire === 'burning') continue
          if (!best || dist(c, u) < dist(best, u)) best = c
        }
        if (!best) continue
        u.q = best.q
        u.r = best.r
        u.route = []
        u.trail = [key(best.q, best.r)]
      }
      recalc(g)
      return true
    case 'addTeam':
      if (!a.name.trim()) return false
      addTeam(g, a.name.trim(), a.arriveTurn ?? (g.phase === 'teams' || g.phase === 'fire' ? g.turn + 1 : 1))
      if (g.phase === 'teams' || g.phase === 'fire') log(g, 'system', `Team ${a.name.trim()} added, joining at turn ${g.teams[g.teams.length - 1].arriveTurn}`)
      return true
    case 'teamArrive': {
      const t = g.teams.find((x) => x.id === a.teamId)
      const turn = clamp(Math.round(a.turn) || 1, 1, 999)
      if (!t || t.arriveTurn === turn) return false
      t.arriveTurn = turn
      if (g.phase === 'teams' || g.phase === 'fire') log(g, 'system', turn <= g.turn ? `${t.name} released to the fireground` : `${t.name} held until turn ${turn}`)
      return true
    }
    case 'removeTeam':
      if (g.phase !== 'setup') return false
      g.teams = g.teams.filter((t) => t.id !== a.teamId)
      g.units = g.units.filter((u) => u.teamId !== a.teamId)
      return true
    case 'addUnit':
      return addUnit(g, a.teamId, a.unitType, a.key)
    case 'mission':
      Object.assign(g.mission, a.patch)
      return true
    case 'objectiveAdd':
      if (!a.text.trim()) return false
      g.mission.objectives.push({ text: a.text.trim(), done: false })
      return true
    case 'objectiveRemove':
      if (!g.mission.objectives[a.index]) return false
      g.mission.objectives.splice(a.index, 1)
      return true
    case 'objectiveToggle': {
      const o = g.mission.objectives[a.index]
      if (!o) return false
      o.done = !o.done
      if (g.phase !== 'setup' && g.phase !== 'lobby') log(g, 'system', `Objective ${o.done ? 'achieved' : 'reopened'}: ${o.text}`)
      return true
    }
    case 'config':
      Object.assign(g.config, a.patch)
      g.config.startMin = clamp(Math.round(g.config.startMin) || 0, 0, 1439)
      g.config.maxTurns = clamp(Math.round(g.config.maxTurns) || 0, 0, 200)
      g.config.actionMin = clamp(Math.round(g.config.actionMin * 2) / 2 || 0, 0, 30)
      g.config.rosPct = clamp(Math.round(g.config.rosPct) || 0, 10, 400)
      g.config.sightM = clamp(Math.round(g.config.sightM / 50) * 50 || 0, 100, 5000)
      g.config.blind = !!g.config.blind
      if ((g.phase === 'teams' || g.phase === 'fire') && a.patch.blind !== undefined) log(g, 'system', `Blind mode turned ${g.config.blind ? 'on' : 'off'} for players`)
      return true
    case 'equipment': {
      const base = UNIT_TYPES[a.id]
      const placed = g.units.filter((u) => u.type === a.id).length
      const e = { ...g.config.equipment[a.id], ...a.patch }
      e.count = clamp(Math.round(e.count) || 0, 0, 20)
      e.actions = clamp(Math.round(e.actions) || 0, 1, 4)
      e.water = base.water > 0 ? clamp(Math.round(e.water) || 0, 1, 12) : 0
      e.speedPct = clamp(Math.round(e.speedPct) || 0, 25, 300)
      if (g.phase === 'setup') {
        if (!e.enabled) g.units = g.units.filter((u) => u.type !== a.id)
        else if (e.count < placed) e.count = placed
      }
      g.config.equipment = { ...g.config.equipment, [a.id]: e }
      if (g.phase === 'setup') resetUnits(g)
      return true
    }
    case 'cardEnable':
      g.config.cards[a.cardId] = a.on
      return true
    case 'renameTeam': {
      const team = g.teams.find((t) => t.id === a.teamId)
      if (!team || !a.name.trim()) return false
      team.name = a.name.trim()
      return true
    }
    case 'join': {
      const team = g.teams.find((t) => t.id === a.teamId)
      const name = a.name.trim()
      if (!team || !name) return false
      for (const t of g.teams) t.players = t.players.filter((p) => p.toLowerCase() !== name.toLowerCase())
      team.players.push(name)
      return true
    }
    case 'leave': {
      const team = g.teams.find((t) => t.id === a.teamId)
      if (!team || !team.players.includes(a.name)) return false
      team.players = team.players.filter((p) => p !== a.name)
      return true
    }
    case 'publish':
      if (g.phase !== 'setup' || !g.units.length) return false
      g.phase = 'lobby'
      return true
    case 'unpublish':
      if (g.phase !== 'lobby') return false
      g.phase = 'setup'
      return true
    case 'removeUnit':
      g.units = g.units.filter((u) => u.id !== a.unitId)
      return true
    case 'wind':
      g.wind = { dir: ((Math.round(a.dir) % 360) + 360) % 360, speed: clamp(Math.round(a.speed) || 0, 0, 120) }
      if (g.phase !== 'setup') log(g, 'system', `Wind set to ${compass(g.wind.dir)} at ${g.wind.speed} km/h`)
      return true
    case 'fdr':
      g.fdr = clamp(a.fdr, 0, 3)
      if (g.phase !== 'setup') log(g, 'system', `Fire danger set to ${FDR[g.fdr].name}`)
      return true
    case 'start':
      if ((g.phase !== 'setup' && g.phase !== 'lobby') || !g.units.length) return false
      g.turn = 1
      g.log = []
      for (const u of g.units) {
        u.trail = [key(u.q, u.r)]
        u.aboard = 0
      }
      g.radio = []
      g.intel = {}
      g.bulletin = null
      g.dealt = []
      resetUnits(g)
      advanceTeam(g, 0)
      log(g, 'system', `Scenario started. Wind ${compass(g.wind.dir)} at ${g.wind.speed} km/h, fire danger ${FDR[g.fdr].name}.`)
      return true
    case 'move': {
      const u = g.units.find((x) => x.id === a.unitId)
      const dest = g.cells[a.key]
      if (!u || !dest || !isActive(g, u)) return false
      const path = pathTo(travelField(g, u), key(u.q, u.r), a.key)
      if (!path || !path.length) return false
      u.route = path
      u.carry = 0
      const eta = arrival(g, u, routeMinutes(g, u))
      advance(g, u)
      if (u.route.length) log(g, 'action', `${u.name} is en route to ${cellRef(dest)}, expected ${eta.clock} (turn ${eta.turn})`)
      return true
    }
    case 'radio': {
      const u = g.units.find((x) => x.id === a.unitId)
      const text = a.text.trim().replace(/\s+/g, ' ').slice(0, 280)
      if (!u || !text || !canRadio(g, u)) return false
      u.radioed = true
      g.radio.push({ turn: g.turn, clock: clockAt(g, g.turnMin - u.mp), unitId: u.id, unit: u.name, teamId: u.teamId, ref: cellRef(u), to: a.to, text })
      log(g, 'action', `${u.name} to ${a.to === 'all' ? 'all teams' : 'command'}: "${text}"`)
      return true
    }
    case 'halt': {
      const u = g.units.find((x) => x.id === a.unitId)
      if (!u || !u.route.length || !isActive(g, u)) return false
      u.route = []
      u.carry = 0
      log(g, 'action', `${u.name} is holding at ${cellRef(u)}`)
      return true
    }
    case 'act':
      return act(g, a.unitId, a.action, a.key)
    case 'endTeam':
      if (g.phase !== 'teams') return false
      for (const u of g.units) if (u.route.length && isActive(g, u)) advance(g, u)
      advanceTeam(g, g.activeTeam + 1)
      return true
    case 'resolveFire':
      if (g.phase !== 'fire') return false
      resolveFire(g)
      return true
    case 'card':
      return playCard(g, a)
    case 'dismiss':
      if (!g.lastCard) return false
      g.lastCard = null
      return true
    case 'end':
      if (g.phase === 'setup' || g.phase === 'ended') return false
      g.phase = 'ended'
      log(g, 'system', 'Scenario ended')
      return true
    default:
      return false
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const LETTER: Record<string, Terrain> = { g: 'grass', s: 'scrub', f: 'forest', u: 'urban', w: 'water', b: 'bare' }

function demo(): Game {
  const g = createGame(undefined, DEFAULT_GRID)
  const at = (col: number, row: number) => g.cells[colRow(col, row)]
  for (let row = 0; row < g.grid.rows; row++) {
    for (let col = 0; col < g.grid.cols; col++) {
      const i = row * g.grid.cols + col
      const c = at(col, row)
      c.terrain = LETTER[DEMO_TERRAIN[i]] ?? 'grass'
      c.road = ((parseInt(DEMO_ROADS[i >> 2], 16) >> (3 - (i & 3))) & 1) === 1
      if (c.road) c.links = B64.indexOf(DEMO_LINKS[i])
    }
  }
  for (const [col, row, name] of DEMO_ASSETS) at(col, row).asset = { name, lost: false }
  for (const [col, row, name] of DEMO_WATER) at(col, row).water = name
  at(24, 14).evac = 'Jindabyne Memorial Hall'
  g.wind = { dir: 270, speed: 20 }
  g.config.equipment = { ...g.config.equipment, boat: { ...g.config.equipment.boat, enabled: true, count: 1 } }
  g.config.maxTurns = 18
  g.mission = {
    title: 'Operation Ridgeline',
    location: 'Jindabyne, NSW',
    type: 'Property protection',
    briefing:
      'A grass fire has started on the western edge of Jindabyne under a freshening westerly. It is expected to run through open country toward Snowy Mountains Grammar School and the township through the afternoon. Hold it west of town and protect the listed assets.',
    objectives: [
      { text: 'Stop the fire before it reaches the township', done: false },
      { text: 'No loss of Snowy Mountains Grammar School or Jindabyne Central School', done: false },
      { text: 'All crews accounted for at end of exercise', done: false },
    ],
  }
  const units: [string, [UnitTypeId, number, number][]][] = [
    ['Alpha', [['tanker', 23, 16], ['light', 22, 16]]],
    ['Bravo', [['tanker', 23, 17], ['dozer', 22, 17]]],
    ['Charlie', [['crew', 21, 16], ['heli', 24, 16]]],
    ['Marine', [['boat', 25, 10]]],
  ]
  for (const [name, list] of units) {
    const team = addTeam(g, name)
    for (const [type, col, row] of list) addUnit(g, team.id, type, colRow(col, row))
  }
  ignite(g, at(1, 17))
  ignite(g, at(1, 18))
  g.log = []
  recalc(g)
  return g
}

export const SMOKE_GROUND = 2
export const SMOKE_AIR = 5

export function sightCells(g: Game, u: Unit) {
  return Math.max(1, Math.round(g.config.sightM / g.grid.cellM)) * (typeOf(g, u.type).domain === 'air' ? 3 : 1)
}

export function surveyCells(g: Game, u: Unit) {
  return sightCells(g, u) * 3
}

function look(g: Game, u: Unit, range: number, smoke: number) {
  const mine = (g.intel[u.teamId] ??= {})
  let fire = 0
  let hidden = false
  for (let dq = -range; dq <= range; dq++) {
    for (let dr = Math.max(-range, -dq - range); dr <= Math.min(range, -dq + range); dr++) {
      const k = key(u.q + dq, u.r + dr)
      const c = g.cells[k]
      if (!c) continue
      let depth = 0
      for (const [q, r] of lineCells(u, c)) if (g.cells[key(q, r)]?.fire === 'burning') depth++
      if (depth >= smoke) {
        hidden = true
        continue
      }
      mine[k] = { turn: g.turn, fire: c.fire, intensity: c.intensity }
      if (c.fire === 'burning') fire++
    }
  }
  return { fire, hidden }
}

function observe(g: Game) {
  for (const u of g.units) if (u.status === 'ok' && hasArrived(g, u.teamId)) look(g, u, sightCells(g, u), 99)
}

export function reduce(state: Game, a: Action): Game {
  if (a.type === 'new') return createGame(undefined, state.grid)
  if (a.type === 'demo') return demo()
  const g = structuredClone(state)
  if (!apply(g, a)) return state
  recalc(g)
  if (g.config.blind && (g.phase === 'teams' || g.phase === 'fire')) observe(g)
  return g
}

export function summary(g: Game) {
  const cells = Object.values(g.cells)
  const ha = cellHectares(g.grid)
  const assets = cells.filter((c) => c.asset)
  return {
    burntHa: cells.filter((c) => c.fire !== 'none').length * ha,
    burning: cells.filter((c) => c.fire === 'burning').length,
    assetsLost: assets.filter((c) => c.asset!.lost).length,
    assetsTotal: assets.length,
    unitsLost: g.units.filter((u) => u.status === 'lost').length,
    waiting: cells.filter((c) => c.civilians).length,
    aboard: g.units.reduce((n, u) => n + (u.status === 'ok' ? u.aboard : 0), 0),
  }
}
