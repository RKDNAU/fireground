import type { ActionId, Config, Mission, Terrain, UnitTypeId } from './types'

export interface TerrainDef {
  name: string
  color: string
  ros0: number
  windK: number
  burnMin: number
  load: number
}

export const TERRAIN: Record<Terrain, TerrainDef> = {
  grass: { name: 'Grass', color: '#d4d96b', ros0: 2, windK: 0.45, burnMin: 20, load: 1 },
  scrub: { name: 'Scrub', color: '#9aa857', ros0: 1.5, windK: 0.3, burnMin: 30, load: 1.5 },
  forest: { name: 'Forest', color: '#2f6b3a', ros0: 1, windK: 0.25, burnMin: 60, load: 2.5 },
  urban: { name: 'Built-up', color: '#c9b8a0', ros0: 0.5, windK: 0.2, burnMin: 90, load: 2 },
  water: { name: 'Water', color: '#3b82c4', ros0: 0, windK: 0, burnMin: 0, load: 0 },
  bare: { name: 'Bare ground', color: '#d8c39a', ros0: 0, windK: 0, burnMin: 0, load: 0 },
}

export const TERRAINS = Object.keys(TERRAIN) as Terrain[]

export const hasFuel = (t: Terrain) => TERRAIN[t].ros0 > 0

export const FDR = [
  { name: 'Moderate', mult: 0.6, color: '#64bf30' },
  { name: 'High', mult: 1, color: '#fedd3a' },
  { name: 'Extreme', mult: 1.5, color: '#f78100' },
  { name: 'Catastrophic', mult: 2.2, color: '#b2001a' },
]

export const GUST: Record<number, number> = {
  2: 0.6,
  3: 0.7,
  4: 0.8,
  5: 0.9,
  6: 1,
  7: 1,
  8: 1,
  9: 1.1,
  10: 1.2,
  11: 1.3,
  12: 1.5,
}

export const ACTIONS: Record<ActionId, string> = {
  attack: 'Direct attack',
  wet: 'Wet down',
  line: 'Build line',
  backburn: 'Backburn',
  refill: 'Refill',
  rescue: 'Rescue',
  dropoff: 'Drop off',
  surveil: 'Survey',
}

export interface UnitType {
  id: UnitTypeId
  name: string
  abbr: string
  domain: 'ground' | 'air' | 'water'
  actions: number
  water: number
  range: number
  speed: Partial<Record<Terrain | 'road', number>>
  can: ActionId[]
  bonus: Partial<Record<ActionId, number>>
}

const everywhere = (kmh: number) => ({ road: kmh, grass: kmh, scrub: kmh, forest: kmh, urban: kmh, water: kmh, bare: kmh })

export const UNIT_TYPES: Record<UnitTypeId, UnitType> = {
  tanker: {
    id: 'tanker',
    name: 'Tanker',
    abbr: 'TKR',
    domain: 'ground',
    actions: 2,
    water: 4,
    range: 1,
    speed: { road: 30, urban: 3, bare: 10, grass: 8, scrub: 4, forest: 2 },
    can: ['attack', 'wet', 'backburn', 'refill', 'rescue', 'dropoff', 'surveil'],
    bonus: { attack: 1 },
  },
  light: {
    id: 'light',
    name: 'Light unit',
    abbr: 'LU',
    domain: 'ground',
    actions: 2,
    water: 2,
    range: 1,
    speed: { road: 40, urban: 4, bare: 15, grass: 12, scrub: 6, forest: 3 },
    can: ['attack', 'wet', 'backburn', 'refill', 'rescue', 'dropoff', 'surveil'],
    bonus: { rescue: 1, surveil: 1 },
  },
  dozer: {
    id: 'dozer',
    name: 'Dozer',
    abbr: 'DZR',
    domain: 'ground',
    actions: 2,
    water: 0,
    range: 1,
    speed: { road: 8, urban: 2, bare: 6, grass: 6, scrub: 4, forest: 3 },
    can: ['line', 'surveil'],
    bonus: { line: 2 },
  },
  crew: {
    id: 'crew',
    name: 'Hand crew',
    abbr: 'CRW',
    domain: 'ground',
    actions: 2,
    water: 0,
    range: 1,
    speed: { road: 20, urban: 4, bare: 5, grass: 4, scrub: 3, forest: 2 },
    can: ['attack', 'line', 'backburn', 'rescue', 'dropoff', 'surveil'],
    bonus: { attack: -1, backburn: 1 },
  },
  heli: {
    id: 'heli',
    name: 'Helicopter',
    abbr: 'HEL',
    domain: 'air',
    actions: 2,
    water: 2,
    range: 1,
    speed: everywhere(120),
    can: ['attack', 'wet', 'refill', 'rescue', 'dropoff', 'surveil'],
    bonus: { attack: 1 },
  },
  boat: {
    id: 'boat',
    name: 'Fire boat',
    abbr: 'BOAT',
    domain: 'water',
    actions: 2,
    water: 0,
    range: 1,
    speed: { water: 30 },
    can: ['attack', 'wet', 'rescue', 'dropoff', 'surveil'],
    bonus: {},
  },
}

export const UNIT_TYPE_IDS = Object.keys(UNIT_TYPES) as UnitTypeId[]

export const TEAM_COLORS = ['#e63946', '#2a9df4', '#f4a52a', '#8e5bd9', '#2bb673', '#e85d9f']

export interface CardDef {
  id: string
  title: string
  text: string
  target: 'none' | 'unit' | 'cell' | 'team'
}

export const CARDS: CardDef[] = [
  { id: 'windchange', title: 'Wind change', text: 'A front arrives. The wind backs 90° and strengthens by 15 km/h.', target: 'none' },
  { id: 'backs45', title: 'Wind backs', text: 'The wind swings 45° anticlockwise.', target: 'none' },
  { id: 'veers45', title: 'Wind veers', text: 'The wind swings 45° clockwise.', target: 'none' },
  { id: 'gusts', title: 'Gusting winds', text: 'Wind speed increases by 20 km/h.', target: 'none' },
  { id: 'lull', title: 'Wind eases', text: 'Wind speed drops by 15 km/h.', target: 'none' },
  { id: 'fdrup', title: 'Conditions worsen', text: 'The fire danger rating rises one level.', target: 'none' },
  { id: 'rain', title: 'Passing shower', text: 'The fire danger rating drops one level and every active fire cell is knocked down one level this turn.', target: 'none' },
  { id: 'spot', title: 'Spot fire', text: 'Embers start a new fire at the chosen location.', target: 'cell' },
  { id: 'powerline', title: 'Powerlines down', text: 'Fallen lines start a fire and block ground access to the chosen location for 2 turns.', target: 'cell' },
  { id: 'treedown', title: 'Tree across the road', text: 'Ground units cannot enter the chosen location for 3 turns.', target: 'cell' },
  { id: 'civilians', title: 'Residents trapped', text: 'People are sheltering at the chosen location. A unit must reach them, pick them up and carry them to an evacuation point set by the scenario master before the fire arrives.', target: 'cell' },
  { id: 'breakdown', title: 'Appliance breakdown', text: 'The chosen unit is out of action for the rest of this turn and all of next turn.', target: 'unit' },
  { id: 'pump', title: 'Pump failure', text: 'The chosen unit loses all of its water.', target: 'unit' },
  { id: 'fatigue', title: 'Crew fatigue', text: 'The chosen unit takes -1 on every roll for 3 turns.', target: 'unit' },
  { id: 'vip', title: 'Media on the fireground', text: 'The chosen unit must escort a media crew and can do nothing else this turn.', target: 'unit' },
  { id: 'comms', title: 'Comms blackout', text: 'The chosen team loses radio contact. No talking with other teams and no support bonuses until the end of next turn.', target: 'team' },
  { id: 'hydrants', title: 'Water supply failure', text: 'Mains pressure drops. No refilling from town hydrants for 3 turns. Tanks, dams and open water still work.', target: 'none' },
  { id: 'grounded', title: 'Aircraft grounded', text: 'Smoke and turbulence ground all aircraft until the end of next turn.', target: 'none' },
  { id: 'custom', title: 'Scenario inject', text: '', target: 'none' },
]

export const MISSION_TYPES = ['Containment', 'Property protection', 'Evacuation support', 'Backburn operation', 'Multi-agency exercise', 'Custom']

const DEFAULT_COUNTS: Record<UnitTypeId, number> = { tanker: 4, light: 2, dozer: 1, crew: 2, heli: 1, boat: 0 }

export function defaultConfig(): Config {
  const equipment = {} as Config['equipment']
  for (const id of UNIT_TYPE_IDS) {
    equipment[id] = { enabled: DEFAULT_COUNTS[id] > 0, count: DEFAULT_COUNTS[id], water: UNIT_TYPES[id].water, actions: UNIT_TYPES[id].actions, speedPct: 100 }
  }
  const cards: Record<string, boolean> = {}
  for (const c of CARDS) cards[c.id] = true
  return { equipment, cards, startMin: 12 * 60, maxTurns: 0, actionMin: 3, rosPct: 100, spotting: true, blind: true, sightM: 300 }
}

export const defaultMission = (): Mission => ({ title: '', location: '', type: MISSION_TYPES[0], briefing: '', objectives: [] })
