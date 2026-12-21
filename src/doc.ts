import { TERRAIN } from './engine/data'
import { reduce, type Action } from './engine/game'
import { colOf, key } from './engine/hex'
import type { Game, Phase } from './engine/types'
import { isRecorded, perform, replay, type Step } from './journal'

export interface Doc {
  game: Game
  steps: Step[]
  base: Game | null
  baseline: Game | null
}

export type Op = { type: 'do'; action: Action; note: string; at: number } | { type: 'revert'; n: number } | { type: 'note'; n: number; text: string } | { type: 'reset' }

export interface Entry {
  id: string
  title: string
  location: string
  type: string
  phase: Phase
  turn: number
  maxTurns: number
  updatedAt: number
  teams: number
  units: number
  players: number
  cols: number
  rows: number
  cellM: number
  thumb: string
  hasBaseline: boolean
  cloud?: boolean
}

export function applyOp(s: Doc, op: Op): Doc {
  if (op.type === 'reset') return s.baseline ? { game: s.baseline, steps: [], base: null, baseline: s.baseline } : s
  if (op.type === 'note') return op.n >= 1 && op.n <= s.steps.length ? { ...s, steps: s.steps.map((step, i) => (i === op.n - 1 ? { ...step, note: op.text } : step)) } : s
  if (op.type === 'revert') return s.base && op.n >= 1 && op.n < s.steps.length ? { ...s, game: replay(s.base, s.steps, op.n), steps: s.steps.slice(0, op.n) } : s
  const starting = op.action.type === 'start'
  if (starting || (s.base && isRecorded(s.game))) {
    const out = perform(s.game, op.action, op.at, op.note)
    if (!out) return s
    return starting ? { game: out.game, steps: [out.step], base: s.game, baseline: s.game } : { ...s, game: out.game, steps: [...s.steps, out.step] }
  }
  const game = reduce(s.game, op.action)
  return game === s.game ? s : { ...s, game }
}

export function upgrade(game: Game | null): Game | null {
  if (!game || game.version !== 2 || !game.cells) return null
  for (const u of game.units) u.trail ??= [key(u.q, u.r)]
  for (const t of game.teams) t.arriveTurn ??= 1
  for (const u of game.units) u.radioed ??= false
  for (const u of game.units) u.aboard ??= 0
  game.radio ??= []
  game.config.blind ??= false
  game.intel ??= {}
  game.bulletin ??= null
  game.dealt ??= []
  game.config.sightM ??= 300
  for (const c of Object.values(game.cells)) c.evac ??= null
  return game
}

export function thumbnail(game: Game) {
  const canvas = document.createElement('canvas')
  const sx = 4
  const sy = 3.46
  canvas.width = Math.ceil((game.grid.cols + 0.5) * sx)
  canvas.height = Math.ceil(game.grid.rows * sy + 1)
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.fillStyle = '#14171a'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  for (const c of Object.values(game.cells)) {
    ctx.fillStyle = c.fire === 'burning' ? '#ff6a00' : c.fire === 'burnt' ? '#0c0c0c' : c.asset ? '#ffffff' : TERRAIN[c.terrain].color
    ctx.fillRect((colOf(c.q, c.r) + (c.r % 2 ? 0.5 : 0)) * sx, c.r * sy, sx, sy + 0.6)
  }
  return canvas.toDataURL('image/png')
}

export function entryOf(id: string, game: Game, hasBaseline: boolean): Entry {
  return {
    id,
    title: game.mission.title,
    location: game.mission.location,
    type: game.mission.type,
    phase: game.phase,
    turn: game.turn,
    maxTurns: game.config.maxTurns,
    updatedAt: Date.now(),
    teams: game.teams.length,
    units: game.units.length,
    players: game.teams.reduce((n, t) => n + t.players.length, 0),
    cols: game.grid.cols,
    rows: game.grid.rows,
    cellM: game.grid.cellM,
    thumb: thumbnail(game),
    hasBaseline,
  }
}

export function newDoc(game: Game): Doc {
  return { game, steps: [], base: isRecorded(game) ? game : null, baseline: null }
}

export function setupCopy(doc: Doc): Game {
  const copy = structuredClone(doc.baseline ?? doc.game)
  copy.mission.title = `${copy.mission.title || 'Untitled scenario'} (copy)`
  copy.phase = 'setup'
  for (const t of copy.teams) t.players = []
  return copy
}
