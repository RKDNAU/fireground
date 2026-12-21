import { sightCells } from './game'
import { key } from './hex'
import type { Game, Sighting } from './types'

export interface Fog {
  now: Set<string>
  seen: Set<string>
}

export function sighting(g: Game, teamIds: string[], k: string): Sighting | null {
  let best: Sighting | null = null
  for (const id of teamIds) {
    const s = g.intel[id]?.[k]
    if (s && (!best || s.turn > best.turn)) best = s
  }
  return best
}

export function vision(g: Game, teamIds: string[]): Fog {
  const now = new Set<string>()
  const seen = new Set<string>()
  const mark = (set: Set<string>, q: number, r: number, range: number) => {
    for (let dq = -range; dq <= range; dq++) {
      for (let dr = Math.max(-range, -dq - range); dr <= Math.min(range, -dq + range); dr++) {
        const k = key(q + dq, r + dr)
        if (g.cells[k]) set.add(k)
      }
    }
  }
  for (const u of g.units) {
    if (!teamIds.includes(u.teamId)) continue
    const range = sightCells(g, u)
    for (const k of u.trail) {
      const c = g.cells[k]
      if (c) mark(seen, c.q, c.r, range)
    }
    if (u.status === 'ok') mark(now, u.q, u.r, range)
  }
  for (const id of teamIds) for (const k in g.intel[id] ?? {}) seen.add(k)
  for (const k of now) seen.add(k)
  return { now, seen }
}

export function maskGame(g: Game, fog: Fog, teamIds: string[]): Game {
  const cells: Game['cells'] = {}
  for (const k in g.cells) {
    const c = g.cells[k]
    if (fog.now.has(k)) cells[k] = c
    else {
      const known = fog.seen.has(k)
      const s = sighting(g, teamIds, k)
      cells[k] = {
        ...c,
        fire: s ? s.fire : 'none',
        intensity: s ? s.intensity : 0,
        wet: 0,
        line: false,
        blocked: 0,
        civilians: false,
        road: known && c.road,
        asset: known && c.asset ? { ...c.asset, lost: false } : null,
        water: known ? c.water : null,
        evac: known ? c.evac : null,
      }
    }
  }
  return { ...g, cells, units: g.units.filter((u) => teamIds.includes(u.teamId) || fog.now.has(key(u.q, u.r))) }
}
