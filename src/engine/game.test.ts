import { describe, expect, it } from 'vitest'
import { arrival, createGame, evacPoints, headRos, nearestRefill, nearestSafe, odds, pathTo, refillSource, reachable, reduce, roadLinked, rollSpec, routeMinutes, summary, targets, travelField, type Action } from './game'
import { LINKS, cellLatLng, cellRef, colOf, colRow, dist, fromLatLng, fromPoint, key, pos } from './hex'
import type { Game, Grid } from './types'
import { maskGame, sighting, vision } from './vision'

const GRID: Grid = { lat: -36.4, lng: 148.6, cols: 50, rows: 41, cellM: 100 }

const run = (g: Game, ...actions: Action[]) => actions.reduce(reduce, g)

function haversine(a: [number, number], b: [number, number]) {
  const R = 6371008.8
  const rad = Math.PI / 180
  const dLat = (b[0] - a[0]) * rad
  const dLng = (b[1] - a[1]) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

function scenario(windDir: number, speed: number) {
  let g = createGame(7, GRID)
  g = run(
    g,
    { type: 'settings', variable: false },
    { type: 'wind', dir: windDir, speed },
    { type: 'addTeam', name: 'Alpha' },
  )
  g = run(g, { type: 'addUnit', teamId: g.teams[0].id, unitType: 'heli', key: colRow(0, 0) })
  return g
}

const playTurns = (g: Game, n: number) => {
  for (let i = 0; i < n; i++) g = run(g, { type: 'endTeam' }, { type: 'resolveFire' })
  return g
}

describe('grid scale', () => {
  it('spaces neighbouring cells exactly one cell size apart on the ground', () => {
    for (const [q, r] of [[0, 0], [20, 5], [-10, 40], [30, 20]]) {
      const here = cellLatLng(GRID, q, r)
      for (const l of LINKS.slice(0, 6)) {
        const there = cellLatLng(GRID, q + l.dq, r + l.dr)
        expect(Math.abs(haversine(here, there) - 100)).toBeLessThan(0.5)
      }
    }
  })

  it('measures across the whole grid to within 0.3%', () => {
    const a = cellLatLng(GRID, 0, 20)
    const b = cellLatLng(GRID, 40, 20)
    expect(Math.abs(haversine(a, b) - 4000) / 4000).toBeLessThan(0.003)
  })

  it('round-trips between map coordinates and cells', () => {
    for (const [q, r] of [[0, 0], [7, 13], [-5, 30], [22, 9]]) {
      const [lat, lng] = cellLatLng(GRID, q, r)
      expect(fromLatLng(GRID, lat, lng)).toEqual([q, r])
      const p = pos(q, r)
      expect(fromPoint(p.x + 0.2, p.y - 0.2)).toEqual([q, r])
    }
    expect(dist({ q: 0, r: 0 }, { q: 3, r: -1 })).toBe(3)
    expect(cellRef({ q: 0, r: 0 })).toBe('A1')
    expect(cellRef({ q: 27 - 1, r: 2 })).toBe('AB3')
  })
})

describe('dice', () => {
  it('computes 2d6 odds with automatic fail on 2 and success on 12', () => {
    expect(odds(7, 0)).toBeCloseTo(21 / 36)
    expect(odds(2, 0)).toBeCloseTo(35 / 36)
    expect(odds(13, 0)).toBeCloseTo(1 / 36)
    expect(odds(8, 2)).toBeCloseTo(26 / 36)
  })
})

describe('fire spread', () => {
  it('advances the head fire at exactly the stated rate along a grid axis', () => {
    let g = scenario(270, 20)
    g = run(g, { type: 'ignite', key: colRow(5, 20) }, { type: 'start' })
    const perTurn = (headRos(g, 'grass') * g.turnMin) / g.grid.cellM
    expect(perTurn).toBe(2)
    g = playTurns(g, 4)
    const cols = Object.values(g.cells)
      .filter((c) => c.r === 20 && c.fire !== 'none')
      .map((c) => colOf(c.q, c.r))
    expect(Math.max(...cols)).toBe(5 + 8)
    expect(Math.min(...cols)).toBeGreaterThanOrEqual(4)
  })

  it('stays within 12% of the stated rate in the worst off-axis direction', () => {
    let g = scenario(255, 20)
    const origin = g.cells[colRow(8, 20)]
    g = run(g, { type: 'ignite', key: key(origin.q, origin.r) }, { type: 'start' })
    g = playTurns(g, 6)
    const ideal = (headRos(g, 'grass') * g.turnMin * 6) / g.grid.cellM
    const a = (75 * Math.PI) / 180
    const o = pos(origin.q, origin.r)
    let far = 0
    for (const c of Object.values(g.cells)) {
      if (c.fire === 'none') continue
      const p = pos(c.q, c.r)
      far = Math.max(far, (p.x - o.x) * Math.sin(a) + (p.y - o.y) * Math.cos(a))
    }
    expect(far).toBeGreaterThan(ideal * 0.88)
    expect(far).toBeLessThanOrEqual(ideal + 1e-6)
  })

  it('runs with the wind and barely backs into it', () => {
    let g = scenario(0, 30)
    const origin = g.cells[colRow(25, 10)]
    g = run(g, { type: 'ignite', key: key(origin.q, origin.r) }, { type: 'start' })
    g = playTurns(g, 3)
    const burnt = Object.values(g.cells).filter((c) => c.fire !== 'none')
    const south = Math.max(...burnt.map((c) => c.r - origin.r))
    const north = Math.max(...burnt.map((c) => origin.r - c.r))
    expect(south).toBeGreaterThan(north * 3)
    expect(summary(g).burntHa).toBeGreaterThan(10)
  })

  it('does not cross water, bare ground or an intact containment line', () => {
    let g = scenario(270, 20)
    for (let row = 0; row < GRID.rows; row++) g = run(g, { type: 'paint', key: colRow(10, row), terrain: 'bare' })
    g = run(g, { type: 'ignite', key: colRow(5, 20) }, { type: 'start' })
    g = playTurns(g, 8)
    const beyond = Object.values(g.cells).filter((c) => colOf(c.q, c.r) > 10 && c.fire !== 'none')
    expect(beyond).toHaveLength(0)
  })
})

describe('units and turns', () => {
  function crewed() {
    let g = createGame(11, GRID)
    g = run(g, { type: 'settings', variable: false }, { type: 'wind', dir: 270, speed: 0 }, { type: 'addTeam', name: 'Alpha' }, { type: 'addTeam', name: 'Bravo' })
    for (let col = 0; col < 30; col++) g = run(g, { type: 'road', key: colRow(col, 10), on: true })
    g = run(
      g,
      { type: 'addUnit', teamId: g.teams[0].id, unitType: 'tanker', key: colRow(5, 10) },
      { type: 'addUnit', teamId: g.teams[1].id, unitType: 'tanker', key: colRow(6, 10) },
      { type: 'ignite', key: colRow(5, 9) },
    )
    return g
  }

  it('moves to scale: 30 km/h on road, 8 km/h across grass', () => {
    const g = run(crewed(), { type: 'start' })
    const u = g.units[0]
    const reach = reachable(g, u)
    expect(reach[colRow(29, 10)]).toBeCloseTo((24 * 100) / 500)
    const offRoad = Object.keys(reach).filter((k) => !g.cells[k].road)
    const farthest = Math.max(...offRoad.map((k) => (g.cells[k].r > 10 ? dist(g.cells[k], g.cells[colRow(5, 10)]) : 0)))
    expect(farthest).toBeGreaterThanOrEqual(13)
    expect(reach[colRow(5, 9)]).toBeUndefined()
  })

  it('resolves an attack with dice, water and action costs', () => {
    let g = run(crewed(), { type: 'start' })
    const u = g.units[0]
    const fire = colRow(5, 9)
    expect(targets(g, u, 'attack')).toContain(fire)
    const spec = rollSpec(g, u, 'attack', fire)
    expect(spec.tn).toBe(6)
    expect(spec.mods.map((m) => m.label)).toEqual(['Tanker', 'Supporting units'])
    g = run(g, { type: 'act', unitId: u.id, action: 'attack', key: fire })
    const after = g.units[0]
    const roll = g.lastRoll!
    expect(roll.total).toBe(roll.dice[0] + roll.dice[1] + 2)
    if (roll.outcome === 'success' || roll.outcome === 'crit') expect(g.cells[fire].fire).toBe('burnt')
    else expect(g.cells[fire].fire).toBe('burning')
    expect(after.actions).toBeLessThan(2)
    expect(after.water).toBeLessThan(4)
  })

  it('cycles teams, then the fire phase, then a new turn', () => {
    let g = run(crewed(), { type: 'start' })
    expect(g.teams[g.activeTeam].name).toBe('Alpha')
    expect(reachable(g, g.units[1])).toEqual({})
    g = run(g, { type: 'move', unitId: g.units[0].id, key: colRow(10, 10) }, { type: 'endTeam' })
    expect(g.teams[g.activeTeam].name).toBe('Bravo')
    g = run(g, { type: 'endTeam' })
    expect(g.phase).toBe('fire')
    g = run(g, { type: 'resolveFire' })
    expect(g.phase).toBe('teams')
    expect(g.turn).toBe(2)
    expect(g.units[0].mp).toBe(10)
  })

  it('forces a unit out when fire reaches its cell', () => {
    let g = scenario(270, 20)
    g = run(g, { type: 'addUnit', teamId: g.teams[0].id, unitType: 'crew', key: colRow(7, 20) }, { type: 'ignite', key: colRow(5, 20) }, { type: 'start' })
    g = playTurns(g, 1)
    const crew = g.units[1]
    expect(g.cells[colRow(7, 20)].fire).toBe('burning')
    expect(crew.status === 'lost' || (key(crew.q, crew.r) !== colRow(7, 20) && crew.disabled > 0)).toBe(true)
    expect(g.log.some((l) => l.text.startsWith('BURNOVER'))).toBe(true)
  })

  it('applies curly cards', () => {
    let g = run(crewed(), { type: 'start' })
    g = run(g, { type: 'card', cardId: 'windchange' })
    expect(g.wind).toEqual({ dir: 180, speed: 15 })
    g = run(g, { type: 'card', cardId: 'breakdown', unitId: g.units[0].id })
    expect(reachable(g, g.units[0])).toEqual({})
    g = run(g, { type: 'card', cardId: 'spot', key: colRow(20, 20) })
    expect(g.cells[colRow(20, 20)].fire).toBe('burning')
    expect(g.lastCard?.title).toBe('Spot fire')
    expect(run(g, { type: 'card', cardId: 'custom', text: '' })).toBe(g)
  })
})

describe('scenario setup', () => {
  function draft() {
    let g = createGame(3, GRID)
    g = run(g, { type: 'addTeam', name: 'Alpha' })
    return g
  }

  it('limits deployment to the equipment pool', () => {
    let g = draft()
    const teamId = g.teams[0].id
    g = run(g, { type: 'equipment', id: 'dozer', patch: { count: 1 } })
    g = run(g, { type: 'addUnit', teamId, unitType: 'dozer', key: colRow(3, 3) }, { type: 'addUnit', teamId, unitType: 'dozer', key: colRow(4, 3) })
    expect(g.units).toHaveLength(1)
    expect(run(g, { type: 'addUnit', teamId, unitType: 'boat', key: colRow(4, 4) })).toBe(g)
    g = run(g, { type: 'equipment', id: 'dozer', patch: { enabled: false } })
    expect(g.units).toHaveLength(0)
  })

  it('applies equipment variables to units', () => {
    let g = draft()
    g = run(g, { type: 'equipment', id: 'tanker', patch: { water: 9, actions: 3, speedPct: 200 } })
    g = run(g, { type: 'addUnit', teamId: g.teams[0].id, unitType: 'tanker', key: colRow(5, 10) }, { type: 'start' })
    expect(g.units[0].water).toBe(9)
    expect(g.units[0].actions).toBe(3)
    expect(reachable(g, g.units[0])[colRow(15, 10)]).toBeCloseTo((10 * 100) / ((16 * 1000) / 60))
  })

  it('scales fire speed and honours the turn limit', () => {
    let g = scenario(270, 20)
    g = run(g, { type: 'config', patch: { rosPct: 50, maxTurns: 2 } }, { type: 'ignite', key: colRow(5, 20) })
    expect(headRos(g, 'grass')).toBe(10)
    g = run(g, { type: 'publish' })
    expect(g.phase).toBe('lobby')
    g = run(g, { type: 'join', teamId: g.teams[0].id, name: 'Sam' }, { type: 'start' })
    expect(g.teams[0].players).toEqual(['Sam'])
    g = playTurns(g, 2)
    expect(g.phase).toBe('ended')
    const cols = Object.values(g.cells).filter((c) => c.r === 20 && c.fire !== 'none').map((c) => colOf(c.q, c.r))
    expect(Math.max(...cols)).toBe(5 + 2)
  })

  it('only plays curly cards that are in the deck', () => {
    let g = scenario(270, 20)
    g = run(g, { type: 'cardEnable', cardId: 'gusts', on: false }, { type: 'start' })
    expect(run(g, { type: 'card', cardId: 'gusts' })).toBe(g)
    expect(run(g, { type: 'card', cardId: 'lull' }).wind.speed).toBe(5)
  })
})

describe('travel over time', () => {
  function convoy() {
    let g = createGame(5, GRID)
    g = run(g, { type: 'settings', variable: false }, { type: 'wind', dir: 270, speed: 0 }, { type: 'addTeam', name: 'Alpha' }, { type: 'addTeam', name: 'Bravo' })
    g = run(
      g,
      { type: 'addUnit', teamId: g.teams[0].id, unitType: 'tanker', key: colRow(5, 5) },
      { type: 'addUnit', teamId: g.teams[1].id, unitType: 'tanker', key: colRow(40, 5) },
      { type: 'start' },
    )
    return g
  }
  const at = (g: Game) => g.cells[key(g.units[0].q, g.units[0].r)]

  it('takes several turns to cover a long distance and reports the arrival time', () => {
    let g = convoy()
    const dest = g.cells[colRow(5, 35)]
    g = run(g, { type: 'move', unitId: g.units[0].id, key: key(dest.q, dest.r) })
    expect(dist(at(g), dest)).toBe(30 - 13)
    expect(g.units[0].mp).toBe(0)
    expect(targets(g, g.units[0], 'wet')).toEqual([])
    const eta = arrival(g, g.units[0], routeMinutes(g, g.units[0]))
    expect(eta.turn).toBe(3)
    expect(eta.clock).toBe('12:23')
    g = run(g, { type: 'endTeam' }, { type: 'endTeam' }, { type: 'resolveFire' })
    expect(dist(at(g), dest)).toBe(17)
    g = run(g, { type: 'endTeam' })
    expect(dist(at(g), dest)).toBe(4)
    g = run(g, { type: 'endTeam' }, { type: 'resolveFire' }, { type: 'endTeam' })
    expect(at(g)).toBe(g.cells[key(dest.q, dest.r)])
    expect(g.units[0].route).toEqual([])
    expect(g.units[0].mp).toBeCloseTo(7.5)
  })

  it('lets the team change course or halt part way', () => {
    let g = convoy()
    g = run(g, { type: 'move', unitId: g.units[0].id, key: colRow(5, 35) }, { type: 'endTeam' }, { type: 'endTeam' }, { type: 'resolveFire' })
    const turned = g.cells[key(g.units[0].q, g.units[0].r)]
    const west = g.cells[colRow(0, turned.r)]
    g = run(g, { type: 'move', unitId: g.units[0].id, key: key(west.q, west.r) })
    expect(at(g)).toBe(g.cells[key(west.q, west.r)])
    expect(at(g).r).toBe(turned.r)
    let h = convoy()
    h = run(h, { type: 'move', unitId: h.units[0].id, key: colRow(5, 35) }, { type: 'endTeam' }, { type: 'endTeam' }, { type: 'resolveFire' }, { type: 'halt', unitId: h.units[0].id })
    const held = key(h.units[0].q, h.units[0].r)
    h = run(h, { type: 'endTeam' })
    expect(key(h.units[0].q, h.units[0].r)).toBe(held)
    expect(h.units[0].mp).toBe(10)
  })

  it('charges time for actions', () => {
    let g = convoy()
    g = run(g, { type: 'act', unitId: g.units[0].id, action: 'wet', key: colRow(5, 4) })
    expect(g.units[0].mp).toBe(7)
    g = run(g, { type: 'move', unitId: g.units[0].id, key: colRow(5, 13) })
    expect(g.units[0].mp).toBeCloseTo(1)
    expect(targets(g, g.units[0], 'wet')).toEqual([])
  })
})

describe('teams joining later', () => {
  const endRound = (g: Game) => {
    while (g.phase === 'teams') g = reduce(g, { type: 'endTeam' })
    return reduce(g, { type: 'resolveFire' })
  }

  it('keeps a held team out of the turn order until its turn', () => {
    let g = reduce(createGame(3, GRID), { type: 'demo' })
    const bravo = g.teams[1]
    g = run(g, { type: 'teamArrive', teamId: bravo.id, turn: 3 }, { type: 'start' })
    const seen: string[][] = []
    for (let turn = 1; turn <= 3; turn++) {
      const acted: string[] = []
      while (g.phase === 'teams') {
        acted.push(g.teams[g.activeTeam].id)
        g = reduce(g, { type: 'endTeam' })
      }
      seen.push(acted)
      g = reduce(g, { type: 'resolveFire' })
    }
    expect(seen[0]).not.toContain(bravo.id)
    expect(seen[1]).not.toContain(bravo.id)
    expect(seen[2]).toContain(bravo.id)
    expect(g.log.some((l) => l.text === `${bravo.name} has arrived on the fireground`)).toBe(true)
  })

  it('lets the scenario master add a team mid-scenario and release it early', () => {
    let g = run(reduce(createGame(3, GRID), { type: 'demo' }), { type: 'start' })
    g = endRound(g)
    const free = Object.values(g.cells).find((c) => c.terrain === 'grass' && c.fire === 'none')!
    g = run(g, { type: 'addTeam', name: 'Recon', arriveTurn: 5 }, { type: 'addUnit', teamId: g.teams.length ? `t${g.nextId}` : '', unitType: 'light', key: key(free.q, free.r) })
    const recon = g.teams[g.teams.length - 1]
    expect(recon.name).toBe('Recon')
    expect(recon.arriveTurn).toBe(5)
    const unit = g.units.find((u) => u.teamId === recon.id)!
    expect(unit).toBeTruthy()
    expect(cellRef(unit)).toBe(cellRef(free))
    g = endRound(g)
    expect(g.turn).toBe(3)
    let acted: string[] = []
    while (g.phase === 'teams') {
      acted.push(g.teams[g.activeTeam].id)
      g = reduce(g, { type: 'endTeam' })
    }
    expect(acted).not.toContain(recon.id)
    g = reduce(g, { type: 'resolveFire' })
    g = reduce(g, { type: 'teamArrive', teamId: recon.id, turn: g.turn })
    acted = []
    while (g.phase === 'teams') {
      acted.push(g.teams[g.activeTeam].id)
      g = reduce(g, { type: 'endTeam' })
    }
    expect(acted).toContain(recon.id)
  })
})

describe('road travel', () => {
  it('only gives road speed along a real road connection', () => {
    let g = createGame(1, GRID)
    g = run(g, { type: 'addTeam', name: 'Alpha' })
    for (const [col, row] of [[2, 2], [3, 2], [4, 2]]) g = run(g, { type: 'road', key: colRow(col, row), on: true })
    g = run(g, { type: 'addUnit', teamId: g.teams[0].id, unitType: 'tanker', key: colRow(2, 2) }, { type: 'start' })
    const u = g.units[0]
    const joined = travelField(g, u).cost[colRow(4, 2)]
    const split = structuredClone(g)
    split.cells[colRow(2, 2)].links = 0
    split.cells[colRow(3, 2)].links = 0
    split.cells[colRow(4, 2)].links = 0
    const apart = travelField(split, split.units[0]).cost[colRow(4, 2)]
    expect(joined).toBeCloseTo(0.4)
    expect(apart).toBeGreaterThan(joined * 3)
  })

  it('routes the demo tanker along roads rather than through built-up blocks', () => {
    const g = run(reduce(createGame(3, GRID), { type: 'demo' }), { type: 'start' })
    const u = g.units[0]
    const f = travelField(g, u)
    const dest = colRow(11, 15)
    const path = pathTo(f, key(u.q, u.r), dest)!
    let at = g.cells[key(u.q, u.r)]
    let offRoadUrban = 0
    for (const k of path) {
      const n = g.cells[k]
      if (n.terrain === 'urban' && !roadLinked(at, n)) offRoadUrban++
      at = n
    }
    expect(path.length).toBeGreaterThan(8)
    expect(offRoadUrban).toBe(0)
  })
})

describe('importing real terrain over an existing scenario', () => {
  it('puts out fire that ends up in water and moves stranded units', () => {
    let g = createGame(1, GRID)
    g = run(g, { type: 'addTeam', name: 'Alpha' }, { type: 'ignite', key: colRow(5, 5) })
    g = run(g, { type: 'addUnit', teamId: g.teams[0].id, unitType: 'tanker', key: colRow(8, 5) })
    const terrain: Record<string, 'water'> = {}
    for (let col = 3; col <= 10; col++) for (let row = 3; row <= 8; row++) terrain[colRow(col, row)] = 'water'
    g = run(g, { type: 'import', data: { terrain, roads: [], assets: {}, water: {} } })
    expect(g.cells[colRow(5, 5)].fire).toBe('none')
    const u = g.units[0]
    expect(g.cells[key(u.q, u.r)].terrain).not.toBe('water')
    expect(dist(u, g.cells[colRow(8, 5)])).toBeLessThanOrEqual(3)
  })

  it('keeps the demo fire and every demo unit on ground they can use', () => {
    const g = reduce(createGame(3, GRID), { type: 'demo' })
    for (const c of Object.values(g.cells)) if (c.fire === 'burning') expect(c.terrain).not.toBe('water')
    for (const u of g.units) {
      const terrain = g.cells[key(u.q, u.r)].terrain
      if (u.type === 'boat') expect(terrain).toBe('water')
      else if (u.type !== 'heli') expect(terrain).not.toBe('water')
    }
  })
})

describe('refilling', () => {
  it('finds the nearest place a tanker can refill in the demo and lets it refill there', () => {
    let g = run(reduce(createGame(3, GRID), { type: 'demo' }), { type: 'start' })
    const far = colRow(4, 22)
    g.units[0].q = g.cells[far].q
    g.units[0].r = g.cells[far].r
    g.units[0].water = 0
    const u = g.units[0]
    expect(targets(g, u, 'refill')).toEqual([])
    const spot = nearestRefill(g, u)!
    expect(spot).toBeTruthy()
    expect(spot.minutes).toBeGreaterThan(0)
    expect(refillSource(g, u, g.cells[spot.key])).toBe(spot.source)
    u.q = g.cells[spot.key].q
    u.r = g.cells[spot.key].r
    expect(targets(g, u, 'refill')).toEqual([spot.key])
    g = reduce(g, { type: 'act', unitId: u.id, action: 'refill', key: spot.key })
    expect(g.units[0].water).toBe(4)
  })
})

describe('radio', () => {
  it('lets each unit send one message per turn on its own team turn', () => {
    let g = run(reduce(createGame(3, GRID), { type: 'demo' }), { type: 'start' })
    const [a1, a2] = g.units.filter((u) => u.teamId === g.teams[0].id)
    const other = g.units.find((u) => u.teamId === g.teams[1].id)!
    g = run(g, { type: 'radio', unitId: a1.id, to: 'all', text: '  Fire has crossed  the highway ' })
    expect(g.radio).toHaveLength(1)
    expect(g.radio[0]).toMatchObject({ turn: 1, clock: '12:00', unit: a1.name, to: 'all', text: 'Fire has crossed the highway' })
    expect(reduce(g, { type: 'radio', unitId: a1.id, to: 'all', text: 'again' })).toBe(g)
    expect(reduce(g, { type: 'radio', unitId: other.id, to: 'all', text: 'not my turn' })).toBe(g)
    expect(reduce(g, { type: 'radio', unitId: a2.id, to: 'command', text: '   ' })).toBe(g)
    g = run(g, { type: 'radio', unitId: a2.id, to: 'command', text: 'Requesting a second tanker' })
    expect(g.radio.map((m) => m.to)).toEqual(['all', 'command'])
    expect(g.units.find((u) => u.id === a1.id)!.mp).toBe(10)
    while (g.phase === 'teams') g = reduce(g, { type: 'endTeam' })
    g = reduce(g, { type: 'resolveFire' })
    g = run(g, { type: 'radio', unitId: a1.id, to: 'all', text: 'Turn two report' })
    expect(g.radio).toHaveLength(3)
    expect(g.radio[2].turn).toBe(2)
  })

  it('blocks transmissions during a comms blackout', () => {
    let g = run(reduce(createGame(3, GRID), { type: 'demo' }), { type: 'start' })
    g = run(g, { type: 'card', cardId: 'comms', teamId: g.teams[0].id })
    const u = g.units.find((x) => x.teamId === g.teams[0].id)!
    expect(reduce(g, { type: 'radio', unitId: u.id, to: 'all', text: 'hello' })).toBe(g)
  })
})

describe('rescue', () => {
  const aboard = () => {
    for (let seed = 1; seed < 40; seed++) {
      let g = run(reduce(createGame(seed, GRID), { type: 'demo' }), { type: 'start' })
      const u = g.units[0]
      const far = g.cells[colRow(4, 22)]
      u.q = far.q
      u.r = far.r
      const beside = g.cells[colRow(5, 22)]
      beside.civilians = true
      g = reduce(g, { type: 'act', unitId: u.id, action: 'rescue', key: key(beside.q, beside.r) })
      if (g.units[0].aboard === 1) return g
    }
    throw new Error('no successful rescue roll found')
  }

  it('only counts residents as rescued once they are dropped at an evacuation point', () => {
    let g = aboard()
    const u = g.units[0]
    expect(g.stats.rescued).toBe(0)
    expect(g.cells[colRow(5, 22)].civilians).toBe(false)
    expect(targets(g, u, 'dropoff')).toEqual([])
    expect(targets(g, u, 'rescue')).toEqual([])
    const safe = nearestSafe(g, u)!
    expect(safe.place).toBe('Jindabyne Memorial Hall')
    expect(safe.minutes).toBeGreaterThan(0)
    u.q = g.cells[safe.key].q
    u.r = g.cells[safe.key].r
    expect(targets(g, u, 'dropoff')).toEqual([safe.key])
    g = reduce(g, { type: 'act', unitId: u.id, action: 'dropoff', key: safe.key })
    expect(g.stats.rescued).toBe(1)
    expect(g.units[0].aboard).toBe(0)
  })

  it('lets the scenario master close, move and reopen evacuation points during play', () => {
    let g = aboard()
    const hall = colRow(24, 14)
    g = reduce(g, { type: 'evac', key: hall, name: null })
    expect(nearestSafe(g, g.units[0])).toBeNull()
    const town = g.cells[colRow(23, 16)]
    g.units[0].q = town.q
    g.units[0].r = town.r
    expect(targets(g, g.units[0], 'dropoff')).toEqual([])
    g = reduce(g, { type: 'evac', key: colRow(23, 16), name: '' })
    expect(g.cells[colRow(23, 16)].evac).toBe('Jindabyne Fire Station')
    expect(targets(g, g.units[0], 'dropoff')).toEqual([colRow(23, 16)])
    g = reduce(g, { type: 'evac', key: colRow(23, 16), name: '' })
    expect(g.cells[colRow(23, 16)].evac).toBeNull()
    g = reduce(g, { type: 'evac', key: colRow(22, 16), name: 'Relief centre' })
    expect(nearestSafe(g, g.units[0])).toMatchObject({ place: 'Relief centre', minutes: 0 })
  })

  it('does not allow drop-off at a point the fire has reached', () => {
    const g = aboard()
    const u = g.units[0]
    const hall = g.cells[colRow(24, 14)]
    u.q = hall.q
    u.r = hall.r
    expect(targets(g, u, 'dropoff')).toHaveLength(1)
    g.cells[colRow(26, 14)].fire = 'burning'
    expect(targets(g, u, 'dropoff')).toEqual([])
    expect(evacPoints(g)[0].open).toBe(false)
  })
})

describe('blind mode', () => {
  it('shows a team only what its units can see now and have passed', () => {
    let g = run(reduce(createGame(3, GRID), { type: 'demo' }), { type: 'config', patch: { blind: true, sightM: 300 } }, { type: 'start' })
    expect(targets(g, g.units[0], 'surveil')).toHaveLength(1)
    const alpha = g.teams[0].id
    const fog = vision(g, [alpha])
    const fire = Object.values(g.cells).find((c) => c.fire === 'burning')!
    const tanker = g.units[0]
    expect(fog.now.has(key(tanker.q, tanker.r))).toBe(true)
    expect(fog.now.has(key(fire.q, fire.r))).toBe(false)
    const view = maskGame(g, fog, [alpha])
    expect(view.cells[key(fire.q, fire.r)].fire).toBe('none')
    expect(Object.values(view.cells).some((c) => c.fire === 'burning')).toBe(false)
    expect(g.cells[key(fire.q, fire.r)].fire).toBe('burning')
    const boat = g.units.find((u) => u.type === 'boat')!
    expect(view.units.some((u) => u.id === boat.id)).toBe(false)
    const start = key(tanker.q, tanker.r)
    g = reduce(g, { type: 'move', unitId: tanker.id, key: colRow(14, 15) })
    const moved = g.units.find((u) => u.id === tanker.id)!
    expect(key(moved.q, moved.r)).not.toBe(start)
    const after = vision({ ...g, units: [moved] }, [alpha])
    expect(after.now.has(start)).toBe(false)
    expect(after.seen.has(start)).toBe(true)
    const far = Object.keys(g.cells).find((k) => !after.seen.has(k))!
    expect(maskGame(g, after, [alpha]).cells[far].asset).toBeNull()
  })

  it('lets aircraft see further and the master change the settings mid-game', () => {
    let g = run(reduce(createGame(3, GRID), { type: 'demo' }), { type: 'config', patch: { blind: false } }, { type: 'start' })
    expect(targets(g, g.units[0], 'surveil')).toEqual([])
    g = reduce(g, { type: 'config', patch: { blind: true, sightM: 520 } })
    expect(g.config).toMatchObject({ blind: true, sightM: 500 })
    const heli = g.units.find((u) => u.type === 'heli')!
    const crew = g.units.find((u) => u.type === 'crew')!
    expect(vision(g, [heli.teamId]).now.size).toBeGreaterThan(vision({ ...g, units: [crew] }, [crew.teamId]).now.size * 4)
  })
})

describe('survey', () => {
  const scene = (seed: number) => {
    const g = run(reduce(createGame(seed, GRID), { type: 'demo' }), { type: 'config', patch: { blind: true, sightM: 300 } }, { type: 'start' })
    for (const c of Object.values(g.cells)) {
      c.fire = 'none'
      c.intensity = 0
      c.terrain = c.terrain === 'water' ? 'water' : 'grass'
    }
    const u = g.units[0]
    const at = g.cells[colRow(8, 16)]
    u.q = at.q
    u.r = at.r
    for (let col = 13; col <= 17; col++) {
      const c = g.cells[colRow(col, 16)]
      c.terrain = 'grass'
      c.fire = 'burning'
      c.intensity = 2
    }
    return g
  }

  it('maps the near edge of the fire but not what the smoke hides', () => {
    let g: Game | null = null
    for (let seed = 1; seed < 40 && !g; seed++) {
      const tried = reduce(scene(seed), { type: 'act', unitId: scene(seed).units[0].id, action: 'surveil', key: colRow(8, 16) })
      if (tried.lastRoll?.outcome === 'success') g = tried
    }
    expect(g).not.toBeNull()
    const u = g!.units[0]
    const mine = g!.intel[u.teamId]
    expect(u.actions).toBe(scene(1).units[0].actions - 1)
    expect(mine[colRow(13, 16)]).toMatchObject({ fire: 'burning', intensity: 2, turn: 1 })
    expect(mine[colRow(14, 16)].fire).toBe('burning')
    expect(mine[colRow(16, 16)]).toBeUndefined()
    expect(mine[colRow(17, 16)]).toBeUndefined()
    expect(g!.lastRoll!.result).toContain('smoke hides')
    expect(g!.intel[g!.teams[1].id]?.[colRow(13, 16)]).toBeUndefined()
    const fog = vision(g!, [u.teamId])
    expect(fog.now.has(colRow(13, 16))).toBe(false)
    expect(fog.now.has(colRow(14, 16))).toBe(false)
    const view = maskGame(g!, fog, [u.teamId])
    expect(view.cells[colRow(14, 16)].fire).toBe('burning')
    expect(view.cells[colRow(17, 16)].fire).toBe('none')
  })

  it('keeps the surveyed picture as it was while the real fire moves on', () => {
    const g = scene(2)
    const u = g.units[0]
    g.intel[u.teamId] = { [colRow(14, 16)]: { turn: 1, fire: 'burning', intensity: 2 } }
    g.cells[colRow(14, 16)].fire = 'burnt'
    const view = maskGame(g, vision(g, [u.teamId]), [u.teamId])
    expect(view.cells[colRow(14, 16)].fire).toBe('burning')
    expect(sighting(g, [u.teamId], colRow(14, 16))?.turn).toBe(1)
  })
})

describe('situation report', () => {
  const turn = (g: Game) => {
    while (g.phase === 'teams') g = reduce(g, { type: 'endTeam' })
    return reduce(g, { type: 'resolveFire' })
  }
  const lines = (g: Game, head: string) => g.bulletin!.sections.find((s) => s.head === head)?.lines ?? []

  it('narrates the fire run and the next turn when the fire is resolved', () => {
    let g = run(reduce(createGame(5, GRID), { type: 'demo' }), { type: 'start' })
    expect(g.bulletin).toBeNull()
    g = turn(g)
    expect(g.bulletin).toMatchObject({ turn: 1, clock: '12:10' })
    expect(lines(g, 'Fire movement')[0]).toMatch(/^The fire (ran|pushed|crept) about \d+ m to the (east|north-east|south-east) on a 20 km\/h westerly, taking \d+ more cells? \(/)
    expect(lines(g, 'Fire movement').at(-1)).toMatch(/cells are now alight.*ha has burnt so far\.$/)
    expect(lines(g, 'Units')[0]).toBe('No units were caught by the fire.')
    expect(lines(g, 'Next')[0]).toBe('Turn 2 starts at 12:10. Wind is 20 km/h westerly, fire danger High.')
    expect(lines(g, 'Next')).toContain('Alpha moves first.')
    expect(g.bulletin!.sections.filter((s) => s.open).map((s) => s.head)).toEqual(['Units', 'Next'])
  })

  it('reports units caught, property hit and curly cards dealt', () => {
    let g = run(reduce(createGame(5, GRID), { type: 'demo' }), { type: 'start' })
    const ahead = g.cells[colRow(2, 17)]
    ahead.terrain = 'grass'
    ahead.asset = { name: 'Test shed', lost: false }
    g.units[0].q = ahead.q
    g.units[0].r = ahead.r
    g = reduce(g, { type: 'card', cardId: 'gusts' })
    const seen: string[] = []
    for (let i = 0; i < 3; i++) {
      g = turn(g)
      seen.push(...g.bulletin!.sections.flatMap((s) => s.lines))
      if (i === 0) expect(lines(g, 'Curly cards this turn')[0]).toMatch(/^Gusting winds: Wind now W at 40 km\/h\.$/)
      if (i === 1) expect(lines(g, 'Curly cards this turn')).toEqual([])
    }
    expect(seen.some((l) => /^Alpha Tanker 1 was caught by the fire and pulled back to \w+\. Out of action for turn \d+\.$/.test(l))).toBe(true)
    expect(seen).toContain(`Test shed (${cellRef(ahead)}) has been hit by fire.`)
  })
})

describe('wind cards', () => {
  it('can swing the wind by 45 degrees either way', () => {
    let g = run(reduce(createGame(3, GRID), { type: 'demo' }), { type: 'start' })
    expect(g.wind.dir).toBe(270)
    g = reduce(g, { type: 'card', cardId: 'backs45' })
    expect(g.wind).toEqual({ dir: 225, speed: 20 })
    expect(g.lastCard?.detail).toBe('Wind now SW at 20 km/h')
    g = run(g, { type: 'card', cardId: 'veers45' }, { type: 'card', cardId: 'veers45' })
    expect(g.wind.dir).toBe(315)
  })
})
