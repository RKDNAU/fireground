import { describe, expect, it } from 'vitest'
import { createGame, reduce, targets, travelField, type Action } from './engine/game'
import { key } from './engine/hex'
import type { Game } from './engine/types'
import { perform, replay, rowsOf, toCsv, type Step } from './journal'

function session() {
  const lobby = reduce(reduce(createGame(7), { type: 'demo' }), { type: 'publish' })
  const steps: Step[] = []
  const states: Game[] = []
  let game = lobby
  const go = (action: Action, note = '') => {
    const out = perform(game, action, 1000 + steps.length, note)
    if (!out) return false
    game = out.game
    steps.push(out.step)
    states.push(game)
    return true
  }
  return { lobby, steps, states, go, now: () => game }
}

function playSome(s: ReturnType<typeof session>, turns: number) {
  s.go({ type: 'start' })
  for (let t = 0; t < turns; t++) {
    while (s.now().phase === 'teams') {
      const g = s.now()
      const team = g.teams[g.activeTeam]
      for (const u of g.units.filter((x) => x.teamId === team.id && x.status === 'ok')) {
        const field = travelField(s.now(), u)
        const far = Object.keys(field.cost).sort((a, b) => field.cost[b] - field.cost[a])[t % 5]
        if (far) s.go({ type: 'move', unitId: u.id, key: far }, t === 0 ? 'Get closer to the head of the fire' : '')
        const live = s.now().units.find((x) => x.id === u.id)!
        const hit = targets(s.now(), live, 'attack')[0] ?? targets(s.now(), live, 'wet')[0]
        if (hit) s.go({ type: 'act', unitId: u.id, action: targets(s.now(), live, 'attack')[0] ? 'attack' : 'wet', key: hit })
      }
      s.go({ type: 'endTeam' })
    }
    if (t === 1) {
      s.go({ type: 'card', cardId: 'windchange' }, 'Test how the teams respond to a flank becoming the head')
      s.go({ type: 'dismiss' })
    }
    s.go({ type: 'resolveFire' })
  }
}

describe('journal', () => {
  it('replays every recorded step to exactly the state that was played', () => {
    const s = session()
    playSome(s, 4)
    expect(s.steps.length).toBeGreaterThan(20)
    const cache = new Map<number, Game>()
    for (const n of [1, 2, 7, 13, s.steps.length - 1, s.steps.length, 5]) {
      expect(replay(s.lobby, s.steps, n)).toEqual(s.states[n - 1])
      expect(replay(s.lobby, s.steps, n, cache)).toEqual(s.states[n - 1])
    }
    expect(cache.size).toBeGreaterThan(0)
  })

  it('reverting and replaying the same orders gives the same dice, different orders diverge', () => {
    const s = session()
    playSome(s, 3)
    const n = s.steps.findIndex((x) => x.roll) + 1
    expect(n).toBeGreaterThan(0)
    const before = replay(s.lobby, s.steps, n - 1)
    const again = perform(before, s.steps[n - 1].action, 0, '')!
    expect(again.step.roll!.dice).toEqual(s.steps[n - 1].roll!.dice)
    expect(again.game).toEqual(s.states[n - 1])
  })

  it('records who, when, context, dice and the reason given', () => {
    const s = session()
    playSome(s, 3)
    expect(s.steps[0].title).toBe('Scenario commenced')
    const move = s.steps.find((x) => x.action.type === 'move')!
    expect(move.kind).toBe('order')
    expect(move.teamId).toBeTruthy()
    expect(move.note).toBe('Get closer to the head of the fire')
    expect(move.clock).toBe('12:00')
    const card = s.steps.find((x) => x.kind === 'card')!
    expect(card.title).toContain('Wind change')
    expect(card.turn).toBe(2)
    expect(card.clock).toBe('12:10')
    expect(card.wind).toBe('W 20 km/h')
    expect(card.lines.length).toBeGreaterThan(0)
    const roll = s.steps.find((x) => x.roll)
    if (roll) {
      expect(roll.roll!.chance).toBeGreaterThan(0)
      expect(roll.roll!.chance).toBeLessThanOrEqual(1)
    }
    const rows = rowsOf(s.steps)
    expect(rows.some((r) => r.step.action.type === 'dismiss')).toBe(false)
    expect(rows[rows.length - 1].n).toBe(s.steps.length)
    const csv = toCsv(s.now(), s.steps).split('\r\n')
    expect(csv.length).toBe(rows.length + 1)
    expect(csv[0]).toContain('Reason')
  })

  it('keeps the path each unit actually travelled', () => {
    const s = session()
    playSome(s, 3)
    const moved = s.now().units.filter((u) => u.trail.length > 1)
    expect(moved.length).toBeGreaterThan(0)
    for (const u of s.now().units) expect(u.trail[u.trail.length - 1]).toBe(key(u.q, u.r))
    const early = replay(s.lobby, s.steps, 3)
    expect(early.units[0].trail.length).toBeLessThanOrEqual(s.now().units[0].trail.length)
  })

  it('rejected orders are not recorded', () => {
    const s = session()
    s.go({ type: 'start' })
    expect(s.go({ type: 'resolveFire' })).toBe(false)
    expect(s.go({ type: 'move', unitId: 'nope', key: '0,0' })).toBe(false)
    expect(s.steps.length).toBe(1)
  })
})

describe('situation report through the journal', () => {
  it('still lists the curly cards dealt that turn', () => {
    let g = reduce(reduce(reduce(createGame(5), { type: 'demo' }), { type: 'publish' }), { type: 'start' })
    const steps: Step[] = []
    const send = (action: Action) => {
      const out = perform(g, action, 0, '')
      if (out) {
        g = out.game
        steps.push(out.step)
      }
    }
    send({ type: 'card', cardId: 'gusts' })
    while (g.phase === 'teams') send({ type: 'endTeam' })
    send({ type: 'resolveFire' })
    expect(g.bulletin?.sections.find((s) => s.head === 'Curly cards this turn')?.lines).toEqual(['Gusting winds: Wind now W at 40 km/h.'])
    expect(g.dealt).toEqual([])
  })
})
