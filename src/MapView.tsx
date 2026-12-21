import { useEffect, useRef, type MutableRefObject } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { TERRAIN, UNIT_TYPES } from './engine/data'
import { hasArrived } from './engine/game'
import type { Fog } from './engine/vision'
import { cellLatLng, colLabel, corners, key, toLatLng } from './engine/hex'
import type { Cell, Game } from './engine/types'
import { ICONS, unitNumber } from './icons'

export interface RouteLine {
  points: { q: number; r: number }[]
  color: string
  kind: 'route' | 'plan' | 'trail' | 'probe'
}

export interface Tip {
  q: number
  r: number
  lines: string[]
}

const LINE: Record<RouteLine['kind'], L.PolylineOptions> = {
  route: { weight: 4, opacity: 0.95, dashArray: '10 7' },
  plan: { weight: 3, opacity: 0.95, dashArray: '3 9' },
  trail: { weight: 2.5, opacity: 0.9 },
  probe: { weight: 3, opacity: 1, dashArray: '1 8', lineCap: 'round' },
}

export const NO_ROUTES: RouteLine[] = []
export const NONE: Record<string, never> = {}

interface Props {
  game: Game
  routes: RouteLine[]
  selected: string | null
  reach: Record<string, number>
  targets: Record<string, string>
  paintMode: boolean
  grid?: boolean
  fog?: Fog | null
  tip?: Tip | null
  beacon?: { q: number; r: number; label: string; kind: 'refill' | 'safe' | 'step' } | null
  onUnitHover?: (id: string | null) => void
  onCell: (k: string) => void
  onUnit: (id: string) => void
  onHover: (k: string | null) => void
  mapRef: MutableRefObject<L.Map | null>
}

interface State {
  map: L.Map
  renderer: L.Canvas
  lines: L.SVG
  hexes: L.FeatureGroup
  rulerTop: HTMLDivElement
  rulerLeft: HTMLDivElement
  marks: L.LayerGroup
  flames: L.LayerGroup
  embers: Record<string, { level: number; layer: L.Circle }>
  polys: Record<string, L.Polygon>
  sigs: Record<string, string>
  gridSig: string
  down: boolean
}

const FIRE = ['#ffb300', '#ff6a00', '#e01e00']
const EMBER = [0.15, 0.25, 0.36]
const EMBER_SECONDS = [3.4, 1.8, 0.9]
const SQ3 = Math.sqrt(3)

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

function styleFor(c: Cell, setup: boolean, reach: boolean, target: boolean, grid: boolean, veil: number): L.PathOptions {
  const s: L.PathOptions = {
    stroke: true,
    color: '#0b0b0b',
    weight: 0.6,
    opacity: grid ? 0.35 : 0,
    fill: true,
    fillColor: TERRAIN[c.terrain].color,
    fillOpacity: !grid ? 0 : setup ? 0.45 : 0.22,
    dashArray: '',
  }
  if (c.fire === 'burning') {
    s.fillColor = FIRE[c.intensity - 1] ?? FIRE[0]
    s.fillOpacity = 0.82
  } else if (c.fire === 'burnt') {
    s.fillColor = '#141414'
    s.fillOpacity = 0.68
  }
  if (veil > 0) {
    const stale = veil === 1 && c.fire === 'burning'
    s.fillColor = stale ? (FIRE[c.intensity - 1] ?? FIRE[0]) : '#0a0c0d'
    s.fillOpacity = veil === 2 ? 0.93 : stale ? 0.42 : c.fire === 'burnt' ? 0.72 : 0.5
    s.color = stale ? '#ffb300' : '#000000'
    s.weight = stale ? 1.2 : 0.6
    s.dashArray = stale ? '3 4' : ''
    s.opacity = stale ? 0.9 : grid ? 0.3 : 0
  }
  if (c.road && setup) {
    s.color = '#3a3a3a'
    s.weight = 2
    s.opacity = 0.9
  }
  if (c.wet > 0) {
    s.color = '#39b6ff'
    s.weight = 2.5
    s.opacity = 1
  }
  if (c.line) {
    s.color = '#ffe14a'
    s.weight = 3.5
    s.opacity = 1
    s.dashArray = '7 5'
  }
  if (reach) {
    s.color = '#ffffff'
    s.weight = 1.4
    s.opacity = 0.9
    s.opacity = grid ? 0.9 : 0.45
    s.fillOpacity = Math.min(0.9, (s.fillOpacity ?? 0.2) + (grid ? 0.16 : 0.2))
    if (!grid && c.fire === 'none' && veil === 0) s.fillColor = '#ffffff'
  }
  if (target) {
    s.color = '#ff2bd6'
    s.weight = 3
    s.opacity = 1
    s.dashArray = ''
  }
  return s
}

const mark = (html: string) => L.divIcon({ html, className: 'mkwrap', iconSize: [0, 0] })

function drawEdge(s: State, g: Game) {
  const size = s.map.getSize()
  const at = (x: number, y: number) => s.map.latLngToContainerPoint(toLatLng(g.grid, x, y))
  const px = Math.max(1, Math.abs(at(1, 0).x - at(0, 0).x))
  const step = Math.max(1, Math.ceil(26 / px))
  s.map.getContainer().classList.toggle('far', px < 26)
  const top = Math.min(size.y - 18, Math.max(0, at(0, SQ3 / 2 + 0.1).y - 20))
  const left = Math.min(size.x - 28, Math.max(0, at(-0.75, 0).x - 28))
  let cols = ''
  for (let col = 0; col < g.grid.cols; col += step) {
    const x = at(col + 0.25, 0).x
    if (x > left + 30 && x < size.x - 6) cols += `<span style="left:${x.toFixed(1)}px">${colLabel(col)}</span>`
  }
  let rows = ''
  for (let row = 0; row < g.grid.rows; row += step) {
    const y = at(0, (-row * SQ3) / 2).y
    if (y > top + 20 && y < size.y - 6) rows += `<span style="top:${y.toFixed(1)}px">${row + 1}</span>`
  }
  s.rulerTop.style.transform = `translateY(${top.toFixed(1)}px)`
  s.rulerLeft.style.transform = `translateX(${left.toFixed(1)}px)`
  if (s.rulerTop.innerHTML !== cols) s.rulerTop.innerHTML = cols
  if (s.rulerLeft.innerHTML !== rows) s.rulerLeft.innerHTML = rows
}

export function MapView(p: Props) {
  const el = useRef<HTMLDivElement>(null)
  const live = useRef(p)
  live.current = p
  const st = useRef<State | null>(null)

  useEffect(() => {
    const g = live.current.game
    const map = L.map(el.current!, { preferCanvas: true, zoomSnap: 0.25 }).setView([g.grid.lat, g.grid.lng], 14)
    const renderer = L.canvas({ padding: 0.5 })
    const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      attribution: 'Imagery © Esri',
    }).addTo(map)
    const street = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' })
    const layers = L.control.layers({ Satellite: satellite, 'Street map': street }, {}, { position: 'topright' }).addTo(map)
    L.control.scale({ imperial: false, maxWidth: 220 }).addTo(map)
    const hexes = L.featureGroup().addTo(map)
    const rulers = L.DomUtil.create('div', 'rulers', map.getContainer())
    const rulerTop = L.DomUtil.create('div', 'rulerTop', rulers)
    const rulerLeft = L.DomUtil.create('div', 'rulerLeft', rulers)
    const flames = L.layerGroup().addTo(map)
    const marks = L.layerGroup().addTo(map)
    const up = () => {
      if (st.current) st.current.down = false
    }
    window.addEventListener('mouseup', up)
    const lines = L.svg({ padding: 0.5 })
    st.current = { map, renderer, lines, hexes, rulerTop, rulerLeft, marks, flames, embers: {}, polys: {}, sigs: {}, gridSig: '', down: false }
    live.current.mapRef.current = map
    map.on('move zoom resize zoomend', () => {
      if (st.current) drawEdge(st.current, live.current.game)
    })
    const resize = new ResizeObserver(() => map.invalidateSize())
    resize.observe(el.current!)

    const googleKey = import.meta.env.VITE_GOOGLE_MAPS_KEY as string | undefined
    if (googleKey) {
      const script = document.createElement('script')
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(googleKey)}&v=weekly`
      script.async = true
      script.onload = async () => {
        ;(window as unknown as { L: typeof L }).L = L
        await import('leaflet.gridlayer.googlemutant')
        if (!st.current || st.current.map !== map) return
        const make = (type: string) => (L.gridLayer as unknown as { googleMutant: (o: object) => L.Layer }).googleMutant({ type, maxZoom: 21 })
        const hybrid = make('hybrid')
        layers.addBaseLayer(hybrid, 'Google hybrid')
        layers.addBaseLayer(make('roadmap'), 'Google map')
        map.removeLayer(satellite)
        hybrid.addTo(map)
      }
      document.head.appendChild(script)
    }

    return () => {
      window.removeEventListener('mouseup', up)
      resize.disconnect()
      hexes.clearLayers()
      rulers.remove()
      map.remove()
      Object.assign(renderer, { _clear: () => undefined, _draw: () => undefined })
      st.current = null
      live.current.mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const s = st.current
    if (!s) return
    if (p.paintMode) s.map.dragging.disable()
    else s.map.dragging.enable()
  }, [p.paintMode])

  useEffect(() => {
    const s = st.current
    if (!s) return
    const g = p.game
    const gridSig = JSON.stringify(g.grid)
    if (gridSig !== s.gridSig) {
      s.hexes.clearLayers()
      s.flames.clearLayers()
      s.embers = {}
      s.polys = {}
      s.sigs = {}
      for (const k in g.cells) {
        const c = g.cells[k]
        const poly = L.polygon(corners(g.grid, c.q, c.r), { renderer: s.renderer })
        poly.on('mousedown', () => {
          if (!live.current.paintMode) return
          s.down = true
          live.current.onCell(k)
        })
        poly.on('mouseover', () => {
          live.current.onHover(k)
          if (s.down && live.current.paintMode) live.current.onCell(k)
        })
        poly.on('click', () => {
          if (!live.current.paintMode) live.current.onCell(k)
        })
        poly.addTo(s.hexes)
        s.polys[k] = poly
      }
      const fit = () => {
        if (st.current !== s) return
        s.map.invalidateSize()
        s.map.fitBounds(s.hexes.getBounds(), { padding: [30, 30], animate: false })
        drawEdge(s, live.current.game)
      }
      fit()
      requestAnimationFrame(fit)
      s.gridSig = gridSig
    }
    const setup = g.phase === 'setup'
    for (const k in g.cells) {
      const veil = !p.fog || p.fog.now.has(k) ? 0 : p.fog.seen.has(k) ? 1 : 2
      const style = styleFor(g.cells[k], setup, p.reach[k] !== undefined, p.targets[k] !== undefined, p.grid !== false, veil)
      const sig = JSON.stringify(style)
      if (sig !== s.sigs[k]) {
        s.polys[k]?.setStyle(style)
        s.sigs[k] = sig
      }
    }
    for (const k in s.embers) {
      const c = g.cells[k]
      if (c && c.fire === 'burning' && c.intensity === s.embers[k].level && (!p.fog || p.fog.now.has(k))) continue
      s.flames.removeLayer(s.embers[k].layer)
      delete s.embers[k]
    }
    for (const k in g.cells) {
      const c = g.cells[k]
      if (c.fire !== 'burning' || s.embers[k] || (p.fog && !p.fog.now.has(k))) continue
      const level = Math.min(3, Math.max(1, c.intensity))
      const layer = L.circle(cellLatLng(g.grid, c.q, c.r), { radius: g.grid.cellM * EMBER[level - 1], renderer: s.lines, className: `ember e${level}`, interactive: false, stroke: level === 3, weight: 2, color: '#fff7c2', fillColor: '#fff7c2', fillOpacity: 1 }).addTo(s.flames)
      const seed = Math.abs((c.q * 73856093) ^ (c.r * 19349663)) % 1000
      layer.getElement()?.setAttribute('style', `animation-delay:-${((seed / 1000) * EMBER_SECONDS[level - 1]).toFixed(2)}s`)
      s.embers[k] = { level, layer }
    }
    s.marks.clearLayers()
    const add = (c: { q: number; r: number }, html: string, opts: L.MarkerOptions = {}) =>
      L.marker(cellLatLng(g.grid, c.q, c.r), { icon: mark(html), interactive: false, keyboard: false, ...opts }).addTo(s.marks)
    for (const k in g.cells) {
      const c = g.cells[k]
      if (c.water) add(c, `<div class="mk water" title="${esc(c.water)}">${esc(c.water)}</div>`)
      if (c.asset) add(c, `<div class="mk asset${c.asset.lost ? ' lost' : ''}">${esc(c.asset.name)}</div>`)
      if (c.blocked > 0) add(c, `<div class="mk blocked">BLOCKED</div>`)
      if (c.civilians) add(c, `<div class="mk sos">SOS</div>`)
      if (c.evac) add(c, `<div class="mk evac" title="${esc(c.evac)}">EVAC<span> ${esc(c.evac)}</span></div>`, { zIndexOffset: 500 })
    }
    const stack: Record<string, number> = {}
    for (const u of g.units) {
      const k = key(u.q, u.r)
      const n = (stack[k] = (stack[k] ?? 0) + 1) - 1
      const team = g.teams.find((t) => t.id === u.teamId)
      const cls = ['mk unit', u.id === p.selected ? 'sel' : '', u.status === 'lost' ? 'gone' : '', u.disabled > 0 ? 'off' : '', u.aboard > 0 ? 'carrying' : '', hasArrived(g, u.teamId) ? '' : 'staged'].join(' ')
      const html = `<div class="${cls}" style="--team:${team?.color ?? '#888'};margin-left:${n * 16}px;margin-top:${n * 12}px" title="${esc(u.name)} (${UNIT_TYPES[u.type].name})"><svg viewBox="0 0 24 24">${ICONS[u.type]}</svg><b>${unitNumber(u.name)}</b></div>`
      add(u, html, { interactive: true, zIndexOffset: 1000 })
        .on('click', () => live.current.onUnit(u.id))
        .on('mouseover', () => live.current.onUnitHover?.(u.id))
        .on('mouseout', () => live.current.onUnitHover?.(null))
    }
    for (const route of p.routes) {
      if (route.points.length < 2) continue
      L.polyline(
        route.points.map((c) => cellLatLng(g.grid, c.q, c.r)),
        { renderer: s.lines, color: route.color, interactive: false, ...LINE[route.kind] },
      ).addTo(s.marks)
      if (route.kind !== 'trail') add(route.points[route.points.length - 1], `<div class="mk dest" style="border-color:${route.color}"></div>`)
    }
    if (p.beacon) add(p.beacon, `<div class="mk beacon ${p.beacon.kind}">${esc(p.beacon.label)}</div>`, { zIndexOffset: 900 })
    if (p.tip) {
      const [head, ...rest] = p.tip.lines
      add(p.tip, `<div class="mk tip"><b>${esc(head ?? '')}</b>${rest.map((l) => `<span>${esc(l)}</span>`).join('')}</div>`, { zIndexOffset: 3000 })
    }
    for (const k in p.targets) {
      const c = g.cells[k]
      if (c && p.targets[k]) add(c, `<div class="mk odds">${esc(p.targets[k])}</div>`, { zIndexOffset: 2000 })
    }
  }, [p.game, p.selected, p.reach, p.targets, p.routes, p.grid, p.tip, p.beacon, p.fog])

  return <div ref={el} className="map" onMouseLeave={() => p.onHover(null)} />
}
