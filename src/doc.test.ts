import { describe, expect, it } from 'vitest'
import { applyOp, type Doc, type Op } from './doc'
import { createGame, reduce, targets, travelField } from './engine/game'

const LOBBY = reduce(reduce(createGame(11), { type: 'demo' }), { type: 'publish' })

function lobbyDoc(): Doc {
  return { game: structuredClone(LOBBY), steps: [], base: null, baseline: null }
}

function script(doc: Doc, turns: number) {
  const ops: Op[] = []
  let d = doc
  const push = (op: Op) => {
    const next = applyOp(d, op)
    if (next !== d) {
      ops.push(op)
      d = next
    }
  }
  push({ type: 'do', action: { type: 'start' }, note: '', at: 1 })
  for (let t = 0; t < turns; t++) {
    while (d.game.phase === 'teams') {
      const team = d.game.teams[d.game.activeTeam]
      for (const u of d.game.units.filter((x) => x.teamId === team.id && x.status === 'ok')) {
        const field = travelField(d.game, u)
        const far = Object.keys(field.cost).sort((a, b) => field.cost[b] - field.cost[a])[t % 4]
        if (far) push({ type: 'do', action: { type: 'move', unitId: u.id, key: far }, note: '', at: 2 })
        const live = d.game.units.find((x) => x.id === u.id)!
        const hit = targets(d.game, live, 'attack')[0]
        if (hit) push({ type: 'do', action: { type: 'act', unitId: u.id, action: 'attack', key: hit }, note: '', at: 3 })
      }
      push({ type: 'do', action: { type: 'endTeam' }, note: '', at: 4 })
    }
    push({ type: 'do', action: { type: 'resolveFire' }, note: '', at: 5 })
  }
  return { ops, end: d }
}

describe('shared move log', () => {
  it('replaying the same ops on another device gives the same game, dice included', () => {
    const { ops, end } = script(lobbyDoc(), 3)
    const other = ops.reduce(applyOp, lobbyDoc())
    expect(ops.length).toBeGreaterThan(10)
    expect(JSON.stringify(other.game)).toBe(JSON.stringify(end.game))
    expect(other.steps.length).toBe(end.steps.length)
  })

  it('start records the briefing room as base and baseline', () => {
    const lobby = lobbyDoc()
    const started = applyOp(lobby, { type: 'do', action: { type: 'start' }, note: '', at: 1 })
    expect(started.base).toBe(lobby.game)
    expect(started.baseline).toBe(lobby.game)
    expect(started.steps).toHaveLength(1)
  })

  it('revert, note and reset travel as small ops', () => {
    const { end } = script(lobbyDoc(), 2)
    const reverted = applyOp(end, { type: 'revert', n: 3 })
    expect(reverted.steps).toHaveLength(3)
    expect(JSON.stringify(reverted.game)).toBe(JSON.stringify(script(lobbyDoc(), 2).ops.slice(0, 3).reduce(applyOp, lobbyDoc()).game))
    const noted = applyOp(reverted, { type: 'note', n: 2, text: 'Hold the flank' })
    expect(noted.steps[1].note).toBe('Hold the flank')
    const reset = applyOp(noted, { type: 'reset' })
    expect(reset.game.phase).toBe('lobby')
    expect(reset.steps).toHaveLength(0)
    expect(reset.base).toBeNull()
  })

  it('an op that no longer applies after a rebase changes nothing', () => {
    const { end } = script(lobbyDoc(), 1)
    const ended = applyOp(end, { type: 'do', action: { type: 'end' }, note: '', at: 9 })
    const stale = applyOp(ended, { type: 'do', action: { type: 'endTeam' }, note: '', at: 10 })
    expect(stale).toBe(ended)
  })
})
