import { entryOf, newDoc, setupCopy, upgrade, type Doc, type Entry } from './doc'
import { createGame, reduce } from './engine/game'
import type { Game } from './engine/types'
import { isRecorded, type Step } from './journal'

export type { Entry } from './doc'

const INDEX = 'fireground.v2.index'
const gameKey = (id: string) => `fireground.v2.scenario.${id}`
const baseKey = (id: string) => `fireground.v2.baseline.${id}`
const stepsKey = (id: string) => `fireground.v2.journal.${id}`
const originKey = (id: string) => `fireground.v2.origin.${id}`

export function listEntries(): Entry[] {
  try {
    const list = JSON.parse(localStorage.getItem(INDEX) ?? '[]') as Entry[]
    return list.sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

export const newId = () => Math.random().toString(36).slice(2, 10)

export function saveScenario(id: string, game: Game): boolean {
  try {
    localStorage.setItem(gameKey(id), JSON.stringify(game))
    const entry = entryOf(id, game, localStorage.getItem(baseKey(id)) !== null)
    localStorage.setItem(INDEX, JSON.stringify([entry, ...listEntries().filter((e) => e.id !== id)]))
    return true
  } catch {
    return false
  }
}

function read(k: string): Game | null {
  try {
    return upgrade(JSON.parse(localStorage.getItem(k) ?? 'null') as Game | null)
  } catch {
    return null
  }
}

export const loadScenario = (id: string) => read(gameKey(id))

export const loadBaseline = (id: string) => read(baseKey(id))

function put(k: string, v: unknown) {
  if (v === null) localStorage.removeItem(k)
  else localStorage.setItem(k, JSON.stringify(v))
}

export function loadDoc(id: string): Doc | null {
  const game = loadScenario(id)
  if (!game) return null
  const baseline = loadBaseline(id)
  if (!isRecorded(game)) return { game, steps: [], base: null, baseline }
  let steps: Step[] | null = null
  try {
    steps = JSON.parse(localStorage.getItem(stepsKey(id)) ?? 'null') as Step[] | null
  } catch {
    steps = null
  }
  const base = read(originKey(id)) ?? (steps ? baseline : null)
  return base ? { game, steps: steps ?? [], base, baseline } : { game, steps: [], base: game, baseline }
}

export function saveDoc(id: string, doc: Doc): boolean {
  try {
    put(baseKey(id), doc.baseline)
    put(originKey(id), doc.base && doc.base !== doc.baseline ? doc.base : null)
    put(stepsKey(id), doc.steps)
  } catch {
    return false
  }
  return saveScenario(id, doc.game)
}

export function createLocal(doc: Doc) {
  const id = newId()
  return saveDoc(id, doc) ? id : null
}

export const createScenario = (game: Game) => createLocal(newDoc(game))

export function deleteScenario(id: string) {
  localStorage.removeItem(gameKey(id))
  localStorage.removeItem(baseKey(id))
  localStorage.removeItem(stepsKey(id))
  localStorage.removeItem(originKey(id))
  localStorage.setItem(INDEX, JSON.stringify(listEntries().filter((e) => e.id !== id)))
}

export const onInventedGround = (g: Game) => g.mission.location === 'Demo district' && g.grid.cols === 44 && g.grid.rows === 32 && !Object.values(g.cells).some((c) => c.links !== undefined)

export function rebuildOnRealTerrain(id: string) {
  const old = read(gameKey(id))
  if (!old || !onInventedGround(old)) return false
  let game = reduce(createGame(), { type: 'demo' })
  game.mission.title = old.mission.title
  old.teams.forEach((t, i) => {
    if (game.teams[i]) game.teams[i].players = t.players
  })
  let baseline: Game | null = null
  if (old.phase !== 'setup') {
    game = reduce(game, { type: 'publish' })
    if (old.phase !== 'lobby') {
      baseline = game
      game = reduce(game, { type: 'start' })
    }
  }
  return saveDoc(id, { game, steps: [], base: baseline ? game : null, baseline })
}

export function duplicateScenario(id: string) {
  const doc = loadDoc(id)
  return doc ? createScenario(setupCopy(doc)) : null
}

export function resetScenario(id: string) {
  const doc = loadDoc(id)
  return doc?.baseline ? saveDoc(id, { game: doc.baseline, steps: [], base: null, baseline: doc.baseline }) : false
}
