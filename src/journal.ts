import { ACTIONS, CARDS, FDR, TERRAIN, UNIT_TYPES } from './engine/data'
import { clockAt, reduce, rollSpec, summary, type Action } from './engine/game'
import { cellRef, compass } from './engine/hex'
import type { Game, Roll } from './engine/types'

export type StepKind = 'order' | 'turn' | 'card' | 'fire' | 'master' | 'radio'

export interface Step {
  at: number
  action: Action
  kind: StepKind
  turn: number
  clock: string
  teamId: string | null
  title: string
  lines: string[]
  roll: (Roll & { chance: number }) | null
  wind: string
  fdr: string
  burning: number
  burntHa: number
  note: string
}

export interface Row {
  i: number
  n: number
  first: number
  count: number
  step: Step
}

const LOG_CAP = 400
const EVERY = 10
const MERGED = new Set(['paint', 'road', 'clear'])

export const isLive = (g: Game) => g.phase === 'teams' || g.phase === 'fire'
export const isRecorded = (g: Game) => isLive(g) || g.phase === 'ended'

const refOf = (g: Game, k: string | undefined) => (k && g.cells[k] ? cellRef(g.cells[k]) : 'the map')

function describe(g: Game, a: Action): { kind: StepKind; teamId: string | null; title: string } {
  const unit = 'unitId' in a && a.unitId ? g.units.find((u) => u.id === a.unitId) : undefined
  const master = (title: string) => ({ kind: 'master' as const, teamId: null, title })
  switch (a.type) {
    case 'start':
      return { kind: 'turn', teamId: null, title: 'Scenario commenced' }
    case 'end':
      return { kind: 'turn', teamId: null, title: 'Scenario ended' }
    case 'move':
      return { kind: 'order', teamId: unit?.teamId ?? null, title: `${unit?.name ?? 'Unit'} ordered to ${refOf(g, a.key)}` }
    case 'radio':
      return { kind: 'radio', teamId: unit?.teamId ?? null, title: `${unit?.name ?? 'Unit'} to ${a.to === 'all' ? 'all teams' : 'command'}: "${a.text.trim()}"` }
    case 'halt':
      return { kind: 'order', teamId: unit?.teamId ?? null, title: `${unit?.name ?? 'Unit'} told to hold position` }
    case 'act':
      return { kind: 'order', teamId: unit?.teamId ?? null, title: `${unit?.name ?? 'Unit'}: ${ACTIONS[a.action].toLowerCase()} at ${refOf(g, a.key)}` }
    case 'endTeam': {
      const team = g.teams[g.activeTeam]
      return { kind: 'turn', teamId: team?.id ?? null, title: `${team?.name ?? 'Team'} ended their turn` }
    }
    case 'resolveFire':
      return { kind: 'fire', teamId: null, title: 'Fire spread resolved' }
    case 'card': {
      const card = CARDS.find((c) => c.id === a.cardId)
      const team = a.teamId ? g.teams.find((t) => t.id === a.teamId) : undefined
      const on = unit ? ` on ${unit.name}` : a.key ? ` at ${refOf(g, a.key)}` : team ? ` on ${team.name}` : ''
      return { kind: 'card', teamId: null, title: `Curly card: ${card?.title ?? a.cardId}${on}` }
    }
    case 'wind':
      return master(`Wind set to ${compass(a.dir)} ${a.speed} km/h`)
    case 'fdr':
      return master(`Fire danger set to ${FDR[a.fdr]?.name ?? a.fdr}`)
    case 'paint':
      return master(`Ground cover changed to ${TERRAIN[a.terrain].name.toLowerCase()} at ${refOf(g, a.key)}`)
    case 'road':
      return master(`Road drawn at ${refOf(g, a.key)}`)
    case 'clear':
      return master(`Cell cleared at ${refOf(g, a.key)}`)
    case 'ignite':
      return master(`Ignition placed at ${refOf(g, a.key)}`)
    case 'asset':
      return master(`Asset "${a.name ?? ''}" placed at ${refOf(g, a.key)}`)
    case 'config':
      return master(a.patch.blind !== undefined ? `Blind mode turned ${a.patch.blind ? 'on' : 'off'} for players` : a.patch.sightM !== undefined ? `Sight distance set to ${a.patch.sightM} m` : 'Scenario settings changed')
    case 'evac':
      return master(a.name === null || (a.name.trim() === '' && g.cells[a.key]?.evac) ? `Evacuation point at ${refOf(g, a.key)} closed` : `Evacuation point ${a.name.trim() ? `"${a.name.trim()}" ` : ''}opened at ${refOf(g, a.key)}`)
    case 'waterPoint':
      return master(`Water point "${a.name ?? ''}" placed at ${refOf(g, a.key)}`)
    case 'addTeam':
      return master(`Team ${a.name} added${a.arriveTurn ? `, joining at turn ${a.arriveTurn}` : ''}`)
    case 'teamArrive': {
      const team = g.teams.find((t) => t.id === a.teamId)
      return master(a.turn <= g.turn ? `${team?.name ?? 'Team'} released to the fireground` : `${team?.name ?? 'Team'} held until turn ${a.turn}`)
    }
    case 'addUnit':
      return master(`${g.teams.find((t) => t.id === a.teamId)?.name ?? 'Team'} ${UNIT_TYPES[a.unitType].name.toLowerCase()} placed at ${refOf(g, a.key)}`)
    case 'removeUnit':
      return master(`${unit?.name ?? 'Unit'} removed`)
    case 'objectiveToggle': {
      const o = g.mission.objectives[a.index]
      return master(`Objective ${o?.done ? 'reopened' : 'marked achieved'}: ${o?.text ?? ''}`)
    }
    case 'dismiss':
      return master('Curly card acknowledged')
    default:
      return master(a.type)
  }
}

export function perform(prev: Game, action: Action, at: number, note: string): { game: Game; step: Step } | null {
  const probe = { ...prev, log: [] }
  const game = reduce(probe, action)
  if (game === probe) return null
  const lines = game.log.map((l) => l.text)
  if (action.type !== 'start') game.log = [...prev.log, ...game.log].slice(-LOG_CAP)
  const unit = action.type === 'act' ? prev.units.find((u) => u.id === action.unitId) : undefined
  const chance = action.type === 'act' && unit && action.action !== 'refill' && action.action !== 'dropoff' ? rollSpec(prev, unit, action.action, action.key).chance : 0
  const rolled = action.type === 'act' && action.action !== 'refill' && action.action !== 'dropoff'
  const stats = summary(prev)
  return {
    game,
    step: {
      at,
      action,
      ...describe(prev, action),
      turn: action.type === 'start' ? 1 : prev.turn,
      clock: action.type === 'start' ? clockAt(game) : clockAt(prev),
      lines,
      roll: rolled && game.lastRoll ? { ...game.lastRoll, chance } : null,
      wind: `${compass(prev.wind.dir)} ${prev.wind.speed} km/h`,
      fdr: FDR[prev.fdr].name,
      burning: stats.burning,
      burntHa: Math.round(stats.burntHa),
      note: note.trim(),
    },
  }
}

export function replay(base: Game, steps: Step[], n: number, cache?: Map<number, Game>): Game {
  let from = 0
  let game = base
  if (cache) {
    for (const [k, g] of cache) {
      if (k <= n && k > from) {
        from = k
        game = g
      }
    }
  }
  for (let i = from; i < n && i < steps.length; i++) {
    game = reduce(game, steps[i].action)
    if (cache && (i + 1) % EVERY === 0) cache.set(i + 1, game)
  }
  return game
}

export function prune(cache: Map<number, Game>, n: number) {
  for (const k of [...cache.keys()]) if (k > n) cache.delete(k)
}

export function rowsOf(steps: Step[]): Row[] {
  const rows: Row[] = []
  steps.forEach((step, i) => {
    if (step.action.type === 'dismiss') {
      if (rows.length) rows[rows.length - 1].n = i + 1
      return
    }
    const last = rows[rows.length - 1]
    if (last && MERGED.has(step.action.type) && last.step.action.type === step.action.type && last.step.turn === step.turn && last.n === i) {
      last.n = i + 1
      last.count++
      last.step = { ...step, title: `Scenario master edited ${last.count} cells (${step.action.type})`, note: last.step.note || step.note }
      return
    }
    rows.push({ i: rows.length + 1, n: i + 1, first: i + 1, count: 1, step })
  })
  return rows
}

const csv = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`

export function toCsv(game: Game, steps: Step[]) {
  const team = (id: string | null) => game.teams.find((t) => t.id === id)?.name ?? (id ? id : 'Scenario master')
  const head = ['Step', 'Recorded at', 'Turn', 'Scenario time', 'Who', 'Type', 'What happened', 'Outcome', 'Dice', 'Needed', 'Chance', 'Wind', 'Fire danger', 'Cells burning', 'Hectares burnt', 'Reason']
  const lines = rowsOf(steps).map((r) => {
    const s = r.step
    return [
      r.i,
      new Date(s.at).toISOString(),
      s.turn,
      s.clock,
      s.kind === 'fire' ? 'Fire' : team(s.teamId),
      s.kind,
      s.title,
      s.roll ? s.roll.result : s.lines.join(' | '),
      s.roll ? `${s.roll.dice[0]}+${s.roll.dice[1]}=${s.roll.total}` : '',
      s.roll ? `${s.roll.tn}+` : '',
      s.roll ? `${Math.round(s.roll.chance * 100)}%` : '',
      s.wind,
      s.fdr,
      s.burning,
      s.burntHa,
      s.note,
    ]
      .map(csv)
      .join(',')
  })
  return [head.map(csv).join(','), ...lines].join('\r\n')
}
