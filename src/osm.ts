import { RING1, cellLatLng, fromLatLng, key } from './engine/hex'
import type { Game, ImportData, Terrain } from './engine/types'

interface Pt {
  lat: number
  lon: number
}

interface El {
  type: 'node' | 'way' | 'relation'
  lat?: number
  lon?: number
  tags?: Record<string, string>
  geometry?: Pt[]
  members?: { type: string; geometry?: Pt[] }[]
}

const AREAS: [string, RegExp, Terrain][] = [
  ['natural', /^(water|bay)$/, 'water'],
  ['landuse', /^(reservoir|basin)$/, 'water'],
  ['waterway', /^(riverbank|dock)$/, 'water'],
  ['landuse', /^(residential|commercial|industrial|retail|education|institutional)$/, 'urban'],
  ['natural', /^wood$/, 'forest'],
  ['landuse', /^forest$/, 'forest'],
  ['natural', /^(scrub|heath)$/, 'scrub'],
  ['natural', /^grassland$/, 'grass'],
  ['landuse', /^(meadow|farmland|grass|recreation_ground|orchard|vineyard)$/, 'grass'],
  ['leisure', /^(park|golf_course|pitch)$/, 'grass'],
  ['natural', /^(bare_rock|sand|beach|scree)$/, 'bare'],
  ['landuse', /^quarry$/, 'bare'],
]

const RANK: Record<Terrain, number> = { grass: 1, bare: 2, scrub: 3, forest: 4, urban: 5, water: 6 }

const ROADS = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|track|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$/

const AMENITY =
  'fire_station|police|hospital|clinic|school|kindergarten|childcare|college|university|nursing_home|social_facility|community_centre|townhall|place_of_worship|fuel|library'

const WATER_POINTS: Record<string, string> = {
  fire_hydrant: 'Hydrant',
  water_tank: 'Water tank',
  suction_point: 'Suction point',
  fire_water_pond: 'Fire water pond',
  water_tower: 'Water tower',
  storage_tank: 'Storage tank',
  reservoir_covered: 'Covered reservoir',
}

const pretty = (s: string) => {
  const t = s.replace(/_/g, ' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

function inside(lat: number, lon: number, rings: Pt[][]) {
  let hit = false
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[i - 1]
      if (a.lat > lat !== b.lat > lat && lon < ((b.lon - a.lon) * (lat - a.lat)) / (b.lat - a.lat) + a.lon) hit = !hit
    }
  }
  return hit
}

const closed = (ring: Pt[]) => ring.length > 3 && ring[0].lat === ring[ring.length - 1].lat && ring[0].lon === ring[ring.length - 1].lon

interface Sample extends Pt {
  rx: number
  ry: number
}

const ringsOf = (el: El): Pt[][] =>
  el.type === 'way' ? (el.geometry ? [el.geometry] : []) : (el.members ?? []).filter((m) => m.type === 'way' && m.geometry).map((m) => m.geometry!)

function pointOf(el: El): Pt | null {
  if (el.type === 'node' && el.lat !== undefined && el.lon !== undefined) return { lat: el.lat, lon: el.lon }
  const pts = ringsOf(el).flat()
  if (!pts.length) return null
  return { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lon: pts.reduce((s, p) => s + p.lon, 0) / pts.length }
}

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']

async function fetchElements(query: string): Promise<El[]> {
  let last = 'no response'
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2000 * attempt))
    try {
      const res = await fetch(ENDPOINTS[attempt % ENDPOINTS.length], { method: 'POST', body: new URLSearchParams({ data: query }) })
      if (!res.ok) {
        last = `map data service busy (${res.status})`
        continue
      }
      const body = JSON.parse(await res.text()) as { elements?: El[] }
      if (body.elements) return body.elements
      last = 'map data service returned no data'
    } catch {
      last = 'map data service unreachable'
    }
  }
  throw new Error(`${last}. Try again in a minute.`)
}

export async function importOsm(game: Game): Promise<ImportData & { counts: { roads: number; assets: number; water: number } }> {
  const grid = game.grid
  const cells = Object.values(game.cells).map((c) => {
    const [lat, lon] = cellLatLng(grid, c.q, c.r)
    return { k: key(c.q, c.r), lat, lon }
  })
  const pad = 0.002
  const box = [
    Math.min(...cells.map((c) => c.lat)) - pad,
    Math.min(...cells.map((c) => c.lon)) - pad,
    Math.max(...cells.map((c) => c.lat)) + pad,
    Math.max(...cells.map((c) => c.lon)) + pad,
  ].join(',')
  const query = `[out:json][timeout:60];(
way["natural"~"^(water|bay|wood|scrub|heath|grassland|bare_rock|sand|beach|scree)$"](${box});
relation["natural"~"^(water|bay|wood|scrub|heath|grassland)$"](${box});
way["landuse"](${box});
relation["landuse"](${box});
way["leisure"~"^(park|golf_course|pitch)$"](${box});
way["waterway"~"^(riverbank|dock)$"](${box});
way["natural"="coastline"](${box});
way["highway"](${box});
nwr["amenity"~"^(${AMENITY})$"](${box});
nwr["emergency"~"^(fire_hydrant|water_tank|suction_point|fire_water_pond)$"](${box});
nwr["man_made"~"^(water_tower|storage_tank|reservoir_covered|water_works|wastewater_plant)$"](${box});
nwr["power"~"^(substation|plant)$"](${box});
nwr["tourism"~"^(caravan_site|camp_site|hotel|motel)$"](${box});
);out geom;`
  const elements = await fetchElements(query)

  const terrain: Record<string, Terrain> = {}
  const roads = new Set<string>()
  const links: Record<string, number> = {}
  const join = (a: string, b: string) => {
    const ca = game.cells[a]
    const cb = game.cells[b]
    const i = RING1.findIndex(([dq, dr]) => ca.q + dq === cb.q && ca.r + dr === cb.r)
    if (i < 0) return
    links[a] = (links[a] ?? 0) | (1 << i)
    links[b] = (links[b] ?? 0) | (1 << ((i + 3) % 6))
  }
  const assets: Record<string, string> = {}
  const water: Record<string, string> = {}
  const cellAt = (p: Pt) => {
    const [q, r] = fromLatLng(grid, p.lat, p.lon)
    const k = key(q, r)
    return game.cells[k] ? k : null
  }

  const mLat = 111320
  const mLon = 111320 * Math.cos((grid.lat * Math.PI) / 180)
  const coast = new Map<string, Sample[]>()
  const votes: [string | null, string | null][] = []

  for (const el of elements) {
    const tags = el.tags ?? {}
    if (el.type === 'way' && tags.natural === 'coastline' && el.geometry) {
      for (let i = 1; i < el.geometry.length; i++) {
        const a = el.geometry[i - 1]
        const b = el.geometry[i]
        const dx = (b.lon - a.lon) * mLon
        const dy = (b.lat - a.lat) * mLat
        const len = Math.hypot(dx, dy)
        if (!len) continue
        const rx = dy / len
        const ry = -dx / len
        const off = grid.cellM * 0.9
        const steps = Math.max(1, Math.ceil(len / (grid.cellM / 4)))
        for (let s = 0; s <= steps; s++) {
          const p = { lat: a.lat + ((b.lat - a.lat) * s) / steps, lon: a.lon + ((b.lon - a.lon) * s) / steps }
          const k = cellAt(p)
          if (k) coast.set(k, [...(coast.get(k) ?? []), { ...p, rx, ry }])
          votes.push([cellAt({ lat: p.lat + (ry * off) / mLat, lon: p.lon + (rx * off) / mLon }), cellAt({ lat: p.lat - (ry * off) / mLat, lon: p.lon - (rx * off) / mLon })])
        }
      }
      continue
    }
    if (el.type === 'way' && tags.highway && ROADS.test(tags.highway) && el.geometry) {
      let last: string | null = null
      for (let i = 1; i < el.geometry.length; i++) {
        const a = el.geometry[i - 1]
        const b = el.geometry[i]
        const metres = Math.hypot((b.lat - a.lat) * 111000, (b.lon - a.lon) * 111000 * Math.cos((a.lat * Math.PI) / 180))
        const steps = Math.max(1, Math.ceil(metres / (grid.cellM / 4)))
        for (let s = 0; s <= steps; s++) {
          const k = cellAt({ lat: a.lat + ((b.lat - a.lat) * s) / steps, lon: a.lon + ((b.lon - a.lon) * s) / steps })
          if (k) roads.add(k)
          if (k && last && k !== last) join(last, k)
          last = k
        }
      }
      continue
    }
    const area = el.type !== 'node' ? AREAS.find(([tag, re]) => tags[tag] && re.test(tags[tag])) : undefined
    if (area) {
      const rings = ringsOf(el)
      const pts = rings.flat()
      if (pts.length >= 3 && (el.type !== 'way' || closed(rings[0]))) {
        const lo = { lat: Math.min(...pts.map((p) => p.lat)), lon: Math.min(...pts.map((p) => p.lon)) }
        const hi = { lat: Math.max(...pts.map((p) => p.lat)), lon: Math.max(...pts.map((p) => p.lon)) }
        let hits = 0
        for (const c of cells) {
          if (c.lat < lo.lat || c.lat > hi.lat || c.lon < lo.lon || c.lon > hi.lon || !inside(c.lat, c.lon, rings)) continue
          hits++
          if (RANK[area[2]] > RANK[terrain[c.k] ?? 'grass'] || !terrain[c.k]) terrain[c.k] = area[2]
        }
        if (!hits && area[2] === 'water') {
          const p = pointOf(el)
          const k = p && cellAt(p)
          if (k && !water[k]) water[k] = tags.name ?? 'Dam'
        }
      }
    }
    const waterKind = WATER_POINTS[tags.emergency] ?? WATER_POINTS[tags.man_made]
    const assetKind = tags.amenity ?? tags.power ?? tags.tourism ?? (waterKind ? undefined : tags.man_made)
    if (!waterKind && (!assetKind || area)) continue
    const p = pointOf(el)
    const k = p && cellAt(p)
    if (!k) continue
    if (waterKind) {
      if (!water[k]) water[k] = tags.name ?? waterKind
    } else if (!assets[k]) {
      assets[k] = tags.name ?? pretty(assetKind!)
    }
  }
  if (coast.size) {
    const sea: Record<string, number> = {}
    const land: Record<string, number> = {}
    for (const [s, l] of votes) {
      if (s && !coast.has(s)) sea[s] = (sea[s] ?? 0) + 1
      if (l && !coast.has(l)) land[l] = (land[l] ?? 0) + 1
    }
    const seen = new Set<string>()
    for (const start of cells) {
      if (seen.has(start.k) || coast.has(start.k)) continue
      const group = [start.k]
      seen.add(start.k)
      let wet = 0
      let dry = 0
      for (let i = 0; i < group.length; i++) {
        const c = game.cells[group[i]]
        wet += sea[group[i]] ?? 0
        dry += land[group[i]] ?? 0
        for (const [dq, dr] of RING1) {
          const n = key(c.q + dq, c.r + dr)
          if (!game.cells[n] || seen.has(n) || coast.has(n)) continue
          seen.add(n)
          group.push(n)
        }
      }
      if (wet > dry) for (const k of group) terrain[k] = 'water'
    }
    for (const c of cells) {
      const samples = coast.get(c.k)
      if (!samples) continue
      let near = samples[0]
      let best = Infinity
      for (const s of samples) {
        const d = Math.hypot((c.lon - s.lon) * mLon, (c.lat - s.lat) * mLat)
        if (d < best) {
          best = d
          near = s
        }
      }
      if ((c.lon - near.lon) * mLon * near.rx + (c.lat - near.lat) * mLat * near.ry > 0) terrain[c.k] = 'water'
    }
  }
  return {
    terrain,
    roads: [...roads],
    links,
    assets,
    water,
    counts: { roads: roads.size, assets: Object.keys(assets).length, water: Object.keys(water).length },
  }
}
