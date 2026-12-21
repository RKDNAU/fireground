import type { Grid } from './types'

const SQ3 = Math.sqrt(3)

export interface Hex {
  q: number
  r: number
}

export interface Link {
  dq: number
  dr: number
  d: number
  brg: number
  via: [number, number][]
}

export const key = (q: number, r: number) => `${q},${r}`

export const RING1: [number, number][] = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
]

export const pos = (q: number, r: number) => ({ x: q + r / 2, y: (-r * SQ3) / 2 })

export const bearingOf = (dq: number, dr: number) => {
  const p = pos(dq, dr)
  return ((Math.atan2(p.x, p.y) * 180) / Math.PI + 360) % 360
}

export const LINKS: Link[] = [
  ...RING1.map(([dq, dr]) => ({ dq, dr, d: 1, brg: bearingOf(dq, dr), via: [] as [number, number][] })),
  ...RING1.map((a, i) => {
    const b = RING1[(i + 1) % 6]
    const dq = a[0] + b[0]
    const dr = a[1] + b[1]
    return { dq, dr, d: SQ3, brg: bearingOf(dq, dr), via: [a, b] }
  }),
]

export function lineCells(a: Hex, b: Hex): [number, number][] {
  const n = dist(a, b)
  const out: [number, number][] = []
  for (let i = 1; i < n; i++) {
    const t = i / n
    const q = a.q + (b.q - a.q) * t + 1e-6
    const r = a.r + (b.r - a.r) * t + 1e-6
    const s = -q - r
    let rq = Math.round(q)
    let rr = Math.round(r)
    const rs = Math.round(s)
    const dq = Math.abs(rq - q)
    const dr = Math.abs(rr - r)
    const ds = Math.abs(rs - s)
    if (dq > dr && dq > ds) rq = -rr - rs
    else if (dr > ds) rr = -rq - rs
    out.push([rq, rr])
  }
  return out
}

export const dist = (a: Hex, b: Hex) =>
  (Math.abs(a.q - b.q) + Math.abs(a.q + a.r - b.q - b.r) + Math.abs(a.r - b.r)) / 2

export function fromPoint(x: number, y: number): [number, number] {
  const fr = (-2 * y) / SQ3
  const fq = x - fr / 2
  const fy = -fq - fr
  let rx = Math.round(fq)
  let ry = Math.round(fy)
  let rz = Math.round(fr)
  const dx = Math.abs(rx - fq)
  const dy = Math.abs(ry - fy)
  const dz = Math.abs(rz - fr)
  if (dx > dy && dx > dz) rx = -ry - rz
  else if (dy <= dz) rz = -rx - ry
  return [rx, rz]
}

export const colOf = (q: number, r: number) => q + Math.floor(r / 2)

export const colRow = (col: number, row: number) => key(col - Math.floor(row / 2), row)

export function colLabel(col: number) {
  let n = col
  let s = ''
  do {
    s = String.fromCharCode(65 + (n % 26)) + s
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return s
}

export const cellRef = (c: Hex) => colLabel(colOf(c.q, c.r)) + (c.r + 1)

function metresPerDegree(lat: number) {
  const p = (lat * Math.PI) / 180
  return {
    lat: 111132.92 - 559.82 * Math.cos(2 * p) + 1.175 * Math.cos(4 * p) - 0.0023 * Math.cos(6 * p),
    lng: 111412.84 * Math.cos(p) - 93.5 * Math.cos(3 * p) + 0.118 * Math.cos(5 * p),
  }
}

function origin(grid: Grid) {
  const r = Math.floor(grid.rows / 2)
  const c = Math.floor(grid.cols / 2)
  return pos(c - Math.floor(r / 2), r)
}

export function toLatLng(grid: Grid, x: number, y: number): [number, number] {
  const o = origin(grid)
  const m = metresPerDegree(grid.lat)
  return [grid.lat + ((y - o.y) * grid.cellM) / m.lat, grid.lng + ((x - o.x) * grid.cellM) / m.lng]
}

export function fromLatLng(grid: Grid, lat: number, lng: number): [number, number] {
  const o = origin(grid)
  const m = metresPerDegree(grid.lat)
  return fromPoint(((lng - grid.lng) * m.lng) / grid.cellM + o.x, ((lat - grid.lat) * m.lat) / grid.cellM + o.y)
}

export function cellLatLng(grid: Grid, q: number, r: number) {
  const p = pos(q, r)
  return toLatLng(grid, p.x, p.y)
}

export function corners(grid: Grid, q: number, r: number) {
  const p = pos(q, r)
  const R = 1 / SQ3
  return [0, 1, 2, 3, 4, 5].map((i) => {
    const a = (Math.PI / 180) * (60 * i - 30)
    return toLatLng(grid, p.x + R * Math.cos(a), p.y + R * Math.sin(a))
  })
}

export const cellHectares = (grid: Grid) => ((SQ3 / 2) * grid.cellM * grid.cellM) / 10000

export const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']

export const compass = (deg: number) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16]
