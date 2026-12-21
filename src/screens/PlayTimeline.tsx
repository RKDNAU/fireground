import { useMemo, useState } from 'react'
import type { Game } from '../engine/types'
import { toCsv, type Row, type Step } from '../journal'
import { Die, pct, ask } from '../ui'

type Filter = 'all' | 'orders' | 'dice' | 'radio' | 'cards' | 'fire' | 'master'

const FILTERS: { id: Filter; label: string; test: (s: Step) => boolean }[] = [
  { id: 'all', label: 'Everything', test: () => true },
  { id: 'orders', label: 'Team orders', test: (s) => s.kind === 'order' || s.kind === 'turn' },
  { id: 'dice', label: 'Dice rolls', test: (s) => !!s.roll },
  { id: 'radio', label: 'Radio', test: (s) => s.kind === 'radio' },
  { id: 'cards', label: 'Curly cards', test: (s) => s.kind === 'card' },
  { id: 'fire', label: 'Fire', test: (s) => s.kind === 'fire' },
  { id: 'master', label: 'Scenario master', test: (s) => s.kind === 'master' || s.kind === 'card' },
]

const OUTCOME = { crit: 'Critical success', success: 'Success', fail: 'Failed', fumble: 'Mishap' }
const WHO = { order: '', turn: '', radio: '', card: 'Scenario master', fire: 'Fire', master: 'Scenario master' }

interface Props {
  game: Game
  steps: Step[]
  rows: Row[]
  viewN: number | null
  setViewN: (n: number | null) => void
  admin: boolean
  revert: (n: number) => void
  branch: (n: number, label: number) => void
  setNote: (n: number, text: string) => void
  trails: boolean
  setTrails: (v: boolean) => void
}

export function PlayTimeline(p: Props) {
  const [filter, setFilter] = useState<Filter>('all')
  const [back, setBack] = useState(3)
  const total = p.steps.length
  const current = p.viewN ?? total
  const test = FILTERS.find((f) => f.id === filter)!.test
  const groups = useMemo(() => {
    const out: { turn: number; clock: string; rows: Row[] }[] = []
    for (const row of [...p.rows].reverse()) {
      if (!test(row.step)) continue
      const last = out[out.length - 1]
      if (last && last.turn === row.step.turn) {
        last.rows.push(row)
        last.clock = row.step.clock
      } else out.push({ turn: row.step.turn, clock: row.step.clock, rows: [row] })
    }
    return out
  }, [p.rows, filter])

  const teamOf = (id: string | null) => p.game.teams.find((t) => t.id === id)
  const maxBack = Math.max(0, p.rows.length - 1)
  const target = (count: number) => p.rows[p.rows.length - 1 - Math.min(count, maxBack)]

  const revertTo = (row: Row) => {
    const n = row.n
    const lost = p.rows.length - row.i
    if (lost < 1) return
    ask(`Revert to step ${row.i}?`, `The ${lost} later step${lost === 1 ? '' : 's'} will be discarded. Use "Branch from here" instead if you want to keep them.`, 'Revert', () => {
      p.revert(n)
      p.setViewN(null)
    })
  }

  const exportCsv = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([toCsv(p.game, p.steps)], { type: 'text/csv' }))
    a.download = `${(p.game.mission.title || 'scenario').replace(/[^\w-]+/g, '-').toLowerCase()}-decision-log.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  if (!p.rows.length) {
    return (
      <section>
        <h3>Timeline</h3>
        <p className="hint">Nothing recorded yet. Every order, dice roll, curly card and fire phase is logged here from now on.</p>
      </section>
    )
  }

  return (
    <>
      <section className="rewind">
        <h3>
          Decision log <small>{p.rows.length} steps</small>
        </h3>
        <p className="hint">Click any step to see the map and panels as they were just after it. Click it again, or Back to live, to return. Add the reason behind a decision at any time.</p>
        {p.admin && (
          <div className="rewindRow">
            <button disabled={maxBack < 1} onClick={() => p.revert(target(1).n)}>
              Undo last step
            </button>
            <span className="goBack">
              Go back
              <input type="number" min={1} max={Math.max(1, maxBack)} value={back} onChange={(e) => setBack(Math.max(1, Number(e.target.value) || 1))} aria-label="Number of steps to go back" />
              steps
              <button disabled={maxBack < 1} onClick={() => revertTo(target(back))}>
                Revert
              </button>
            </span>
          </div>
        )}
        <div className="rewindRow">
          <label className="check">
            <input type="checkbox" checked={p.trails} onChange={(e) => p.setTrails(e.target.checked)} />
            Show paths taken on the map
          </label>
          <button onClick={exportCsv}>Export log (CSV)</button>
        </div>
        <div className="chips filters">
          {FILTERS.map((f) => (
            <button key={f.id} className={filter === f.id ? 'on' : ''} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </section>

      {groups.length === 0 && <p className="hint">No steps of this kind yet.</p>}
      {groups.map((g) => (
        <section key={g.turn} className="turnGroup">
          <h4>
            Turn {g.turn} <small>from {g.clock}</small>
          </h4>
          <ol className="steps">
            {g.rows.map((row) => {
              const s = row.step
              const team = teamOf(s.teamId)
              const open = current === row.n && p.viewN !== null
              return (
                <li key={row.n} className={`step ${s.kind}${open ? ' open' : ''}${row.n > current ? ' later' : ''}`} style={{ borderLeftColor: team?.color }}>
                  <button className="stepHead" onClick={() => p.setViewN(open ? null : row.n)} aria-expanded={open}>
                    <span className="num">{row.i}</span>
                    <span className="when">{s.clock}</span>
                    <span className="what">
                      <small>{team?.name ?? WHO[s.kind]}</small>
                      {s.title}
                    </span>
                    {s.roll && <span className={`badge ${s.roll.outcome}`}>{OUTCOME[s.roll.outcome]}</span>}
                    {s.note && <span className="badge why">Reason</span>}
                  </button>
                  {open && (
                    <div className="stepBody">
                      {s.roll && (
                        <div className="rollLine">
                          <Die n={s.roll.dice[0]} />
                          <Die n={s.roll.dice[1]} />
                          <span>
                            <b>
                              {s.roll.total} against {s.roll.tn}+
                            </b>{' '}
                            · {pct(s.roll.chance)} chance going in
                            {s.roll.mods.map((m) => `, ${m.label} ${m.value > 0 ? '+' : ''}${m.value}`).join('')}
                          </span>
                        </div>
                      )}
                      {s.lines.map((line, i) => (
                        <p key={i} className="outcome">
                          {line}
                        </p>
                      ))}
                      <dl className="context">
                        <div>
                          <dt>Wind</dt>
                          <dd>{s.wind}</dd>
                        </div>
                        <div>
                          <dt>Danger</dt>
                          <dd>{s.fdr}</dd>
                        </div>
                        <div>
                          <dt>Burning</dt>
                          <dd>{s.burning} cells</dd>
                        </div>
                        <div>
                          <dt>Burnt</dt>
                          <dd>{s.burntHa} ha</dd>
                        </div>
                        <div>
                          <dt>Logged</dt>
                          <dd>{new Date(s.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</dd>
                        </div>
                      </dl>
                      <label className="field">
                        <span>Why was this decision made?</span>
                        <textarea rows={2} placeholder="Reasoning, assumptions, what was known at the time" value={s.note} onChange={(e) => p.setNote(row.n, e.target.value)} />
                      </label>
                      {p.admin && (
                        <div className="chips">
                          <button disabled={row.n >= total} onClick={() => revertTo(row)}>
                            Revert to here
                          </button>
                          <button onClick={() => p.branch(row.n, row.i)}>Branch from here</button>
                        </div>
                      )}
                      {p.admin && <p className="hint">Revert rewinds this scenario. Branch opens a copy at this step and leaves this one untouched, so the same situation can be run again with different decisions.</p>}
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </section>
      ))}
    </>
  )
}
