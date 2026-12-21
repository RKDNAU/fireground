export type Terrain = 'grass' | 'scrub' | 'forest' | 'urban' | 'water' | 'bare'
export type FireState = 'none' | 'burning' | 'burnt'
export type Phase = 'setup' | 'lobby' | 'teams' | 'fire' | 'ended'
export type UnitTypeId = 'tanker' | 'light' | 'dozer' | 'crew' | 'heli' | 'boat'
export type ActionId = 'attack' | 'wet' | 'line' | 'backburn' | 'refill' | 'rescue' | 'dropoff' | 'surveil'
export type Outcome = 'crit' | 'success' | 'fail' | 'fumble'

export interface Cell {
  q: number
  r: number
  terrain: Terrain
  road: boolean
  links?: number
  fire: FireState
  intensity: number
  knock: number
  burnMin: number
  prog: number[] | null
  line: boolean
  wet: number
  blocked: number
  civilians: boolean
  evac: string | null
  asset: { name: string; lost: boolean } | null
  water: string | null
}

export interface Unit {
  id: string
  name: string
  type: UnitTypeId
  teamId: string
  q: number
  r: number
  mp: number
  actions: number
  water: number
  status: 'ok' | 'lost'
  disabled: number
  fatigue: number
  route: string[]
  carry: number
  trail: string[]
  radioed: boolean
  aboard: number
}

export interface RadioMessage {
  turn: number
  clock: string
  unitId: string
  unit: string
  teamId: string
  ref: string
  to: 'all' | 'command'
  text: string
}

export interface Sighting {
  turn: number
  fire: FireState
  intensity: number
}

export interface Team {
  id: string
  name: string
  color: string
  players: string[]
  arriveTurn: number
}

export interface EquipmentCfg {
  enabled: boolean
  count: number
  water: number
  actions: number
  speedPct: number
}

export interface Config {
  equipment: Record<UnitTypeId, EquipmentCfg>
  cards: Record<string, boolean>
  startMin: number
  maxTurns: number
  actionMin: number
  rosPct: number
  spotting: boolean
  blind: boolean
  sightM: number
}

export interface Mission {
  title: string
  location: string
  type: string
  briefing: string
  objectives: { text: string; done: boolean }[]
}

export interface Grid {
  lat: number
  lng: number
  cols: number
  rows: number
  cellM: number
}

export interface Mod {
  label: string
  value: number
}

export interface Roll {
  unitName: string
  action: string
  dice: [number, number]
  mods: Mod[]
  tn: number
  total: number
  outcome: Outcome
  result: string
}

export interface ReportSection {
  head: string
  tone: 'fire' | 'loss' | 'units' | 'cards' | 'next'
  open: boolean
  lines: string[]
}

export interface Bulletin {
  turn: number
  clock: string
  sections: ReportSection[]
}

export interface LogEntry {
  turn: number
  kind: 'action' | 'fire' | 'card' | 'system'
  text: string
}

export interface ImportData {
  terrain: Record<string, Terrain>
  roads: string[]
  links?: Record<string, number>
  assets: Record<string, string>
  water: Record<string, string>
}

export interface Game {
  version: 2
  mission: Mission
  config: Config
  phase: Phase
  turn: number
  turnMin: number
  variable: boolean
  activeTeam: number
  wind: { dir: number; speed: number }
  fdr: number
  grid: Grid
  cells: Record<string, Cell>
  units: Unit[]
  teams: Team[]
  log: LogEntry[]
  radio: RadioMessage[]
  intel: Record<string, Record<string, Sighting>>
  seed: number
  lastRoll: Roll | null
  lastCard: { title: string; text: string; detail: string } | null
  bulletin: Bulletin | null
  dealt: string[]
  effects: { hydrantsOut: number; airGrounded: number; comms: Record<string, number> }
  stats: { rescued: number; casualties: number }
  nextId: number
}
