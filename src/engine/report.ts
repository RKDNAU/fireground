import { FDR } from './data'
import { cellHectares, cellRef, dist, key, pos } from './hex'
import type { Cell, Game, ReportSection } from './types'

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']
const point = (deg: number) => Math.round((((deg % 360) + 360) % 360) / 45) % 8
const windName = (g: Game) => (g.wind.speed > 0 ? `${g.wind.speed} km/h ${POINTS[point(g.wind.dir)]}erly` : 'still air')
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function snapshot(g: Game) {
  const cells = Object.values(g.cells)
  const keys = (test: (c: Cell) => boolean) => new Set(cells.filter(test).map((c) => key(c.q, c.r)))
  const alight = cells.filter((c) => c.fire === 'burning')
  return {
    turn: g.turn,
    alight,
    touched: keys((c) => c.fire !== 'none'),
    lost: keys((c) => !!c.asset?.lost),
    sos: keys((c) => c.civilians),
    lines: keys((c) => c.line),
    shut: keys((c) => !!c.evac && alight.some((f) => dist(f, c) <= 3)),
    units: Object.fromEntries(g.units.map((u) => [u.id, { q: u.q, r: u.r, status: u.status, disabled: u.disabled, aboard: u.aboard }])),
  }
}

export type Before = ReturnType<typeof snapshot>

export function fireReport(g: Game, before: Before, mult: number, spots: string[]): ReportSection[] {
  const cells = Object.values(g.cells)
  const ha = cellHectares(g.grid)
  const m = (n: number) => Math.round(n * g.grid.cellM)
  const alight = cells.filter((c) => c.fire === 'burning')
  const edge = (c: Cell) => alight.reduce((best, f) => Math.min(best, dist(f, c)), Infinity)
  const fresh = cells.filter((c) => c.fire !== 'none' && !before.touched.has(key(c.q, c.r)))
  const front = fresh.filter((c) => !spots.includes(cellRef(c)))

  const fire: string[] = []
  if (front.length && before.alight.length) {
    let reach = 0
    let dx = 0
    let dy = 0
    for (const c of front) {
      let near = before.alight[0]
      for (const f of before.alight) if (dist(f, c) < dist(near, c)) near = f
      reach = Math.max(reach, dist(near, c))
      const a = pos(near.q, near.r)
      const b = pos(c.q, c.r)
      dx += b.x - a.x
      dy += b.y - a.y
    }
    const way = POINTS[point((Math.atan2(dx, dy) * 180) / Math.PI)]
    const verb = m(reach) >= 400 ? 'ran' : m(reach) >= 200 ? 'pushed' : 'crept'
    fire.push(`The fire ${verb} about ${m(reach)} m to the ${way} ${g.wind.speed > 0 ? `on a ${windName(g)}` : 'in still air'}, taking ${plural(front.length, 'more cell')} (${(front.length * ha).toFixed(1)} ha).`)
  } else if (alight.length) {
    fire.push('The fire did not gain ground this turn.')
  }
  if (mult > 1) fire.push(`It burned harder than forecast, spreading at ${mult} times the expected rate.`)
  if (mult < 1) fire.push(`It was quieter than forecast, spreading at ${mult} times the expected rate.`)
  if (spots.length) fire.push(`Embers carried ahead of the front and started ${spots.length === 1 ? 'a spot fire' : 'spot fires'} at ${list(spots)}.`)
  const breached = cells.filter((c) => before.lines.has(key(c.q, c.r)) && !c.line).map(cellRef)
  if (breached.length) fire.push(`The containment line was breached at ${list(breached)}.`)
  const hot = alight.filter((c) => c.intensity >= 3).length
  const burnt = (cells.filter((c) => c.fire !== 'none').length * ha).toFixed(0)
  fire.push(
    alight.length
      ? `${plural(alight.length, 'cell is', 'cells are')} now alight${hot ? `, ${hot} at the highest intensity` : ''}. ${burnt} ha has burnt so far.`
      : `No active fire remains. ${burnt} ha has burnt.`,
  )

  const loss: string[] = []
  for (const c of cells) if (c.asset?.lost && !before.lost.has(key(c.q, c.r))) loss.push(`${c.asset.name} (${cellRef(c)}) has been hit by fire.`)
  for (const c of cells) if (before.sos.has(key(c.q, c.r)) && !c.civilians && c.fire !== 'none') loss.push(`Fire reached the residents sheltering at ${cellRef(c)} before anyone got to them.`)
  for (const c of cells) if (c.evac && !before.shut.has(key(c.q, c.r)) && edge(c) <= 3) loss.push(`Evacuation point ${c.evac} (${cellRef(c)}) is now too close to the fire to use.`)
  for (const c of cells) if (c.civilians) loss.push(`Residents are still waiting at ${cellRef(c)}${alight.length ? `, ${m(edge(c))} m from the fire` : ''}.`)
  const threat = cells
    .filter((c) => c.asset && !c.asset.lost && edge(c) <= 5)
    .sort((a, b) => edge(a) - edge(b))
    .slice(0, 4)
    .map((c) => `${c.asset!.name} (${m(edge(c))} m)`)
  if (threat.length) loss.push(`Closest to the fire edge: ${list(threat)}.`)
  if (!loss.length) loss.push('Nothing was lost this turn and nothing is under immediate threat.')

  const crews: string[] = []
  const next = before.turn + 1
  for (const u of g.units) {
    const was = before.units[u.id]
    if (!was || was.status !== 'ok') continue
    if (u.status !== 'ok') {
      crews.push(`${u.name} was overrun with no way out and is out of the exercise.${was.aboard > 0 ? ' The residents aboard did not reach safety.' : ''}`)
    } else if (u.q !== was.q || u.r !== was.r) {
      crews.push(`${u.name} was caught by the fire and pulled back to ${cellRef(u)}. Out of action for turn ${next}.`)
    } else if (u.disabled >= 2) {
      crews.push(`${u.name} is still out of action for turn ${next}.`)
    } else if (u.disabled === 1) {
      crews.push(`${u.name} is back in action for turn ${next}.`)
    }
    if (u.status === 'ok' && u.aboard > 0) crews.push(`${u.name} still has residents aboard.`)
  }
  if (!crews.some((l) => l.includes('caught') || l.includes('overrun'))) crews.unshift('No units were caught by the fire.')

  const cards = g.dealt.map((t) => (/[.!?]$/.test(t) ? t : `${t}.`))

  const out: ReportSection[] = [
    { head: 'Fire movement', tone: 'fire', open: false, lines: fire },
    { head: 'Losses and threats', tone: 'loss', open: false, lines: loss },
    { head: 'Units', tone: 'units', open: true, lines: crews },
  ]
  if (cards.length) out.push({ head: 'Curly cards this turn', tone: 'cards', open: true, lines: cards })
  return out
}

export function nextReport(g: Game, clock: string): ReportSection {
  const lines: string[] = []
  if (g.phase === 'ended') {
    lines.push('The turn limit has been reached. The scenario is over.')
  } else {
    lines.push(`Turn ${g.turn} starts at ${clock}. Wind is ${windName(g)}, fire danger ${FDR[g.fdr].name}.`)
    for (const t of g.teams) if (t.arriveTurn === g.turn && t.arriveTurn > 1) lines.push(`${t.name} arrives on the fireground this turn.`)
    for (const t of g.teams) if (t.arriveTurn === g.turn + 1) lines.push(`${t.name} is due on the fireground next turn.`)
    if (g.effects.hydrantsOut > 0) lines.push(`Town hydrants are still out for ${plural(g.effects.hydrantsOut, 'more turn')}.`)
    if (g.effects.airGrounded > 0) lines.push(`Aircraft stay grounded for ${plural(g.effects.airGrounded, 'more turn')}.`)
    for (const t of g.teams) if (g.effects.comms[t.id] > 0) lines.push(`${t.name} is still without radio.`)
    const first = g.teams[g.activeTeam]
    if (first) lines.push(`${first.name} moves first.`)
    if (g.config.maxTurns > 0) lines.push(g.turn === g.config.maxTurns ? 'This is the final turn.' : `${plural(g.config.maxTurns - g.turn + 1, 'turn')} remain.`)
  }
  return { head: 'Next', tone: 'next', open: true, lines }
}
