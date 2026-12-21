import { useEffect, useRef } from 'react'
import { arrival, targets, travelField, type Action } from '../engine/game'
import { RING1, cellRef, dist, key, pos, type Hex } from '../engine/hex'
import type { ActionId, Cell, Game, Unit } from '../engine/types'
import type { Row } from '../journal'

export const TOUR_KEY = 'fireground.tour'
export const TOUR_SEED = 20261214
export const TOUR_TITLE = 'Guided demo: Operation Ridgeline'

export interface TourCtx {
  game: Game
  rows: Row[]
  select: (id: string | null) => void
  setTab: (t: 'orders' | 'situation' | 'radio' | 'timeline' | 'master') => void
  setAdmin: (v: boolean) => void
  order: (a: Action) => void
  askRoll: (unitId: string, action: ActionId, k: string) => void
  setSitrep: (v: boolean) => void
  setViewN: (n: number | null) => void
  show: (at: Hex | null) => void
}

interface TourStep {
  title: string
  body: (g: Game) => string[]
  go?: string | ((g: Game) => string)
  spot?: string
  enter?: (c: TourCtx) => void
}

const byType = (g: Game, type: string, team = 0) => g.units.find((u) => u.type === type && u.teamId === g.teams[team]?.id)
const fires = (g: Game) => Object.values(g.cells).filter((c) => c.fire === 'burning')

function flank(g: Game, u: Unit): { cell: Cell; minutes: number } | null {
  const field = travelField(g, u, Infinity, true)
  const a = ((g.wind.dir + 180) * Math.PI) / 180
  let best: { cell: Cell; minutes: number } | null = null
  for (const b of fires(g)) {
    for (const [dq, dr] of RING1) {
      const k = key(b.q + dq, b.r + dr)
      const c = g.cells[k]
      if (!c || c.fire !== 'none' || field.cost[k] === undefined) continue
      const p = pos(c.q, c.r)
      const from = pos(b.q, b.r)
      if ((p.x - from.x) * Math.sin(a) + (p.y - from.y) * Math.cos(a) > 0.3) continue
      if (!best || field.cost[k] < best.minutes) best = { cell: c, minutes: field.cost[k] }
    }
  }
  return best
}

function nearestPlace(g: Game): Cell | null {
  const alight = fires(g)
  const edge = (c: Cell) => alight.reduce((m, f) => Math.min(m, dist(f, c)), Infinity)
  return (
    Object.values(g.cells)
      .filter((c) => c.asset && !c.asset.lost && c.fire === 'none' && c.terrain !== 'water' && !c.civilians && edge(c) >= 3)
      .sort((x, y) => edge(x) - edge(y))[0] ?? null
  )
}

const sos = (g: Game) => Object.values(g.cells).find((c) => c.civilians) ?? null

export const TOUR: TourStep[] = [
  {
    title: 'Welcome to Fireground',
    body: (g) => [
      `This is ${g.mission.title.replace(/^Guided demo: /, '')} at ${g.mission.location}. A grass fire is burning west of town and a ${g.wind.speed} km/h westerly is pushing it towards the houses.`,
      'I will play the first turn for you and explain each step. Every action I take is one you can take yourself in a real scenario. During the demo only the button below is active.',
    ],
    go: 'Start',
    enter: (c) => {
      c.setAdmin(true)
      c.setTab('orders')
      c.select(null)
    },
  },
  {
    title: 'The map',
    body: (g) => [
      `Every cell is ${g.grid.cellM} m across and the letters and numbers along the edges give each one a reference, like a street directory. White labels are establishments, blue ones are water, green is the evacuation point.`,
      'Burning cells glow: a small slow ember is a quiet fire, a large fast one is the hottest. The badge bottom left shows wind and fire danger. Grid On switches the honeycomb off if it gets in the way.',
    ],
    spot: '.wind',
    enter: (c) => c.show(fires(c.game)[0] ?? null),
  },
  {
    title: 'Teams take turns',
    body: (g) => [
      `The strip above the map is the turn order: ${g.teams.map((t) => t.name).join(', ')}, then the fire spreads. One turn is ${g.turnMin} minutes of scenario time.`,
      'Each unit has that many minutes to spend on travel, and a small number of actions. The panel on the right lists the units of the team that is acting.',
    ],
    spot: '.seq',
  },
  {
    title: 'What the players see',
    body: (g) => [
      `I have switched to Player view. This scenario runs in blind mode: a team only sees ${g.config.sightM} m around its own units, plus ground it has already passed.`,
      'The fire is out there in the dark. Players depend on what they find themselves and on what Command tells them over the radio.',
    ],
    spot: '.role',
    enter: (c) => {
      c.setAdmin(false)
      c.select(null)
    },
  },
  {
    title: 'Survey: take a look around',
    body: () => [
      'Alpha Tanker 1 will survey from where it stands. Anything risky is decided by two dice against a target number, and the pop-up shows the odds before you commit.',
      'Press the button and I will roll.',
    ],
    go: 'Roll the dice',
    enter: (c) => {
      const u = byType(c.game, 'tanker')
      if (!u) return
      c.select(u.id)
      c.show(u)
      c.askRoll(u.id, 'surveil', key(u.q, u.r))
    },
  },
  {
    title: 'The result',
    body: (g) => [
      g.lastRoll ? `${g.lastRoll.unitName} rolled ${g.lastRoll.dice[0]} and ${g.lastRoll.dice[1]}: ${g.lastRoll.result}.` : 'The roll is resolving.',
      'A survey maps the ground around the unit, but the fire is 2 km away and out of range from town. Someone has to go and look.',
    ],
    enter: (c) => {
      const u = byType(c.game, 'tanker')
      if (u) c.order({ type: 'act', unitId: u.id, action: 'surveil', key: key(u.q, u.r) })
    },
  },
  {
    title: 'Moving a unit',
    body: (g) => {
      const u = byType(g, 'light')
      return [
        `Alpha Light unit 1 has driven out to ${u ? cellRef(u) : 'the fire'}, on the flank of the fire rather than in front of it. Routes follow roads where they can, and the trip cost travel minutes from the unit's ${g.turnMin}.`,
        'Now that it is within sight, the fire has appeared on the map for Alpha. The dashed trail is the path it took.',
      ]
    },
    enter: (c) => {
      const u = byType(c.game, 'light')
      const to = u && flank(c.game, u)
      if (!u || !to) return
      c.select(u.id)
      c.order({ type: 'move', unitId: u.id, key: key(to.cell.q, to.cell.r) })
      c.show(to.cell)
    },
  },
  {
    title: 'Direct attack',
    body: (g) => {
      const u = byType(g, 'light')
      const ready = !!u && targets(g, u, 'attack').length > 0
      return ready
        ? ['The light unit still has minutes and an action left, so it will attack the nearest burning cell. An action costs time and, for an attack, one load of water.', 'Hotter cells are harder to knock down. Press the button and I will roll.']
        : ['The light unit has no burning cell within reach this turn, so there is nothing to attack yet. On your own turns, pick Direct attack and click a pink cell.']
    },
    go: (g) => {
      const u = byType(g, 'light')
      return u && targets(g, u, 'attack').length ? 'Roll the dice' : 'Next'
    },
    enter: (c) => {
      const u = byType(c.game, 'light')
      const k = u && targets(c.game, u, 'attack')[0]
      if (!u || !k) return
      c.select(u.id)
      c.askRoll(u.id, 'attack', k)
    },
  },
  {
    title: 'Hit or miss',
    body: (g) => [
      g.lastRoll && g.lastRoll.action === 'Direct attack' ? `${g.lastRoll.outcome === 'crit' || g.lastRoll.outcome === 'success' ? 'It worked' : 'No luck this time'}: ${g.lastRoll.result}.` : 'No attack was possible this turn.',
      'A cell may need more than one hit before it is out, and a mishap can cost the unit its water. The roll is kept at the top of the Orders tab and in the Timeline.',
    ],
    enter: (c) => {
      const u = byType(c.game, 'light')
      const k = u && targets(c.game, u, 'attack')[0]
      if (u && k) c.order({ type: 'act', unitId: u.id, action: 'attack', key: k })
    },
  },
  {
    title: 'Radio',
    body: () => [
      'Each unit can send one radio message per turn, to every team or to Command only. It costs no time. Alpha Light has just reported what it found.',
      'In blind mode this is how the other teams learn where the fire is.',
    ],
    spot: '.tabs',
    enter: (c) => {
      const u = byType(c.game, 'light')
      if (!u) return
      c.order({ type: 'radio', unitId: u.id, to: 'all', text: `Alpha Light at ${cellRef(u)}. Grass fire on the western edge, running east towards town. Working the northern flank.` })
      c.setTab('radio')
    },
  },
  {
    title: 'Command sees everything',
    body: (g) => [
      'Back in Admin view, which is Command and the scenario master: the whole fire is visible. Alpha has ended its turn.',
      `${g.teams[g.activeTeam]?.name ?? 'The next team'} is up. Any minutes a unit did not use are gone, so order of play matters.`,
    ],
    spot: '.seq',
    enter: (c) => {
      c.setAdmin(true)
      c.setTab('orders')
      c.select(null)
      c.order({ type: 'endTeam' })
    },
  },
  {
    title: 'A trip longer than one turn',
    body: (g) => {
      const u = byType(g, 'dozer', 1)
      if (!u || !u.route.length) return ['Units can be ordered to a destination further than they can reach this turn. They keep travelling on later turns while other teams play.']
      const end = g.cells[u.route[u.route.length - 1]]
      const eta = arrival(g, u, travelField(g, u, Infinity, true).cost[u.route[u.route.length - 1]] ?? 0)
      return [
        `Bravo Dozer 1 is slow. I have sent it to ${cellRef(end)}, which it will not reach until ${eta.clock} in turn ${eta.turn}. The line on the map is its planned route.`,
        'It keeps driving each turn while the other teams play, and Bravo can change its destination or halt it at any time.',
      ]
    },
    enter: (c) => {
      const u = byType(c.game, 'dozer', 1)
      const to = u && flank(c.game, u)
      if (!u || !to) return
      c.select(u.id)
      c.order({ type: 'move', unitId: u.id, key: key(to.cell.q, to.cell.r) })
      c.show(u)
    },
  },
  {
    title: 'The scenario master',
    body: (g) => [
      'I have ended the remaining turns, so all teams have acted. Before the fire moves, the scenario master can deal a curly card to change the situation.',
      g.lastCard ? `This one is ${g.lastCard.title}: ${g.lastCard.detail || g.lastCard.text}` : 'Cards include wind changes, breakdowns, blocked roads and trapped residents.',
    ],
    spot: '.tabs',
    enter: (c) => {
      c.select(null)
      for (let i = 0; i < c.game.teams.length; i++) c.order({ type: 'endTeam' })
      c.setTab('master')
      c.order({ type: 'card', cardId: 'veers45' })
    },
  },
  {
    title: 'Residents trapped',
    body: (g) => {
      const at = sos(g)
      const evac = Object.values(g.cells).find((c) => c.evac)
      return [
        at ? `Another card: people are sheltering at ${at.asset?.name ?? cellRef(at)} (${cellRef(at)}), marked SOS.` : 'Another card puts residents in the path of the fire, marked SOS.',
        `A unit must reach them, roll to get them aboard, then carry them to an evacuation point${evac ? ` (${evac.evac}, ${cellRef(evac)})` : ''} and Drop off. The master sets those points in this tab and can move them mid-scenario.`,
      ]
    },
    enter: (c) => {
      c.order({ type: 'dismiss' })
      const at = nearestPlace(c.game)
      if (!at) return
      c.order({ type: 'card', cardId: 'civilians', key: key(at.q, at.r) })
      c.show(at)
    },
  },
  {
    title: 'The fire moves',
    body: () => [
      'With every team done, the master resolves the fire. It spreads by fuel, wind and fire danger at true scale, and can throw spot fires ahead of itself in strong wind.',
      'The situation report narrates what happened: where the fire ran, what was lost or is under threat, any units caught, cards dealt, and what comes next.',
    ],
    enter: (c) => {
      c.order({ type: 'dismiss' })
      c.setTab('orders')
      c.setSitrep(true)
      c.order({ type: 'resolveFire' })
    },
  },
  {
    title: 'Look back at any moment',
    body: () => [
      'Every order, roll, card and fire phase is in the Timeline. I have opened an earlier step: the map now shows the fireground exactly as it was then.',
      'From any step the master can revert the scenario, or branch a copy to replay the same situation with different decisions. Each step can also carry the reason it was made.',
    ],
    spot: '.tabs',
    enter: (c) => {
      c.setSitrep(false)
      c.setTab('timeline')
      const row = c.rows.find((r) => r.step.action.type === 'move') ?? c.rows[0]
      if (row) c.setViewN(row.n)
    },
  },
  {
    title: 'That is one turn',
    body: () => [
      'You have seen the whole loop: orders, dice, radio, curly cards, the fire phase and the timeline. This demo is not kept, and Finish takes you back to Scenarios.',
      'To play this ground yourself, choose Add demo scenario. To run your own exercise, choose New scenario: pick a real location, set the mission, equipment, teams and conditions, then open it for players to join.',
    ],
    go: 'Finish',
    enter: (c) => {
      c.setViewN(null)
      c.setTab('orders')
      c.select(null)
    },
  },
]

export function TourCoach(p: { at: number; game: Game; next: () => void; end: () => void }) {
  const step = TOUR[p.at]
  const last = p.at === TOUR.length - 1
  const label = !step ? '' : typeof step.go === 'function' ? step.go(p.game) : (step.go ?? 'Next')

  const box = useRef<HTMLDivElement>(null)
  const go = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!step?.spot) return
    const el = document.querySelector(step.spot)
    el?.classList.add('tourSpot')
    return () => el?.classList.remove('tourSpot')
  }, [p.at])

  useEffect(() => {
    document.body.classList.add('touring')
    const keys = (e: KeyboardEvent) => {
      if (box.current?.contains(e.target as Node)) return
      go.current?.focus()
      e.preventDefault()
      e.stopPropagation()
    }
    const stray = (e: FocusEvent) => {
      if (!box.current?.contains(e.target as Node)) go.current?.focus()
    }
    window.addEventListener('keydown', keys, true)
    window.addEventListener('focusin', stray, true)
    return () => {
      document.body.classList.remove('touring')
      window.removeEventListener('keydown', keys, true)
      window.removeEventListener('focusin', stray, true)
    }
  }, [])

  useEffect(() => {
    go.current?.focus()
  }, [p.at])

  if (!step) return null
  return (
    <div className="coach" role="dialog" aria-label="Guided demo" ref={box}>
      <small>
        Guided demo · {p.at + 1} of {TOUR.length}
        <i style={{ width: `${((p.at + 1) / TOUR.length) * 100}%` }} />
      </small>
      <h3>{step.title}</h3>
      {step.body(p.game).map((line, i) => (
        <p key={i}>{line}</p>
      ))}
      <div className="coachRow">
        {!last && <button onClick={p.end}>End demo</button>}
        <button className="go" ref={go} onClick={last ? p.end : p.next}>
          {label}
        </button>
      </div>
    </div>
  )
}
