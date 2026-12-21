import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { cloudOn, createCloud, currentSession, isMember, onSession, openCloud, Sync, type SyncState } from './cloud'
import { applyOp, type Doc, type Op } from './doc'
import type { Action } from './engine/game'
import type { Game } from './engine/types'
import { prune, replay } from './journal'
import { Builder } from './screens/Builder'
import { Home } from './screens/Home'
import { Lobby } from './screens/Lobby'
import { Login } from './screens/Login'
import { Play } from './screens/Play'
import { TOUR_KEY } from './screens/Tour'
import { createLocal, loadDoc, onInventedGround, rebuildOnRealTerrain, saveDoc } from './store'
import { TopBar, ask } from './ui'

type Route = { id: string; cloud: boolean } | null

const readHash = (): Route => {
  const m = location.hash.match(/^#\/(s|c)\/([\w-]+)/)
  return m ? { id: m[2], cloud: m[1] === 'c' } : null
}

export interface Seat {
  value: string | null
  set: (v: string | null) => void
}

export interface ScreenProps {
  game: Game
  send: (a: Action, note?: string) => void
  admin: boolean
  setAdmin: (v: boolean) => void
  onExit: () => void
  seat: Seat
}

interface Shared {
  admin: boolean
  setAdmin: (v: boolean) => void
  onExit: () => void
  onOpen: (id: string, cloud: boolean) => void
}

const seatKey = (id: string) => `fireground.seat.${id}`

function useSeat(id: string): Seat {
  const [value, setValue] = useState(() => localStorage.getItem(seatKey(id)) || null)
  return {
    value,
    set: (v) => {
      if (v) localStorage.setItem(seatKey(id), v)
      else localStorage.removeItem(seatKey(id))
      setValue(v)
    },
  }
}

function useCache(doc: Doc) {
  const cache = useRef(new Map<number, Game>())
  const seen = useRef(doc)
  if (seen.current !== doc) {
    const was = seen.current
    if (was.base !== doc.base) cache.current.clear()
    else {
      let i = 0
      while (i < was.steps.length && i < doc.steps.length && was.steps[i] === doc.steps[i]) i++
      prune(cache.current, i)
    }
    seen.current = doc
  }
  return cache.current
}

function ScenarioView(p: Shared & { id: string; cloud: boolean; doc: Doc; apply: (op: Op) => void; banner: string | null; sync: SyncState | null; persistNow?: () => void }) {
  const { doc } = p
  const { game, steps, base } = doc
  const cache = useCache(doc)
  const seat = useSeat(p.id)

  const send = (a: Action, note = '') => p.apply({ type: 'do', action: a, note, at: Date.now() })
  const stateAt = (n: number) => (base && n < steps.length ? replay(base, steps, n, cache) : game)
  const revert = (n: number) => {
    if (base && n >= 1 && n < steps.length) p.apply({ type: 'revert', n })
  }
  const branch = async (n: number, label: number) => {
    const fork: Doc = { game: structuredClone(stateAt(n)), steps: steps.slice(0, n), base, baseline: doc.baseline }
    fork.game.mission.title = `${game.mission.title || 'Untitled scenario'} (branch at step ${label})`
    const id = p.cloud ? await createCloud(fork) : createLocal(fork)
    if (id) p.onOpen(id, p.cloud)
  }
  const screen: ScreenProps = { game, send, admin: p.admin, setAdmin: p.setAdmin, onExit: p.onExit, seat }

  return (
    <div className="shell">
      {p.banner && <div className="banner">{p.banner}</div>}
      {p.sync === 'offline' && <div className="banner">Connection lost. Moves are kept on this device and sent when it reconnects.</div>}
      {!p.cloud && onInventedGround(game) && (
        <div className="banner ground">
          <span>This demo was made on invented ground, so its lake, fire and units do not line up with the map.</span>
          {p.admin && (
            <button
              onClick={() =>
                ask('Rebuild on real terrain?', 'The scenario is rebuilt on real Jindabyne ground. It restarts from turn 1 and its decision log is cleared.', 'Rebuild', () => {
                  p.persistNow?.()
                  if (rebuildOnRealTerrain(p.id)) location.reload()
                })
              }
            >
              Rebuild on real terrain
            </button>
          )}
        </div>
      )}
      {game.phase === 'setup' ? (
        p.admin ? (
          <Builder {...screen} />
        ) : (
          <>
            <TopBar title={game.mission.title} phase={game.phase} admin={p.admin} setAdmin={p.setAdmin} onHome={p.onExit} />
            <div className="empty">
              <h2>This scenario is still being prepared</h2>
              <p>The admin has not opened it yet. It opens here by itself once it is ready to join.</p>
              <button onClick={p.onExit}>Back to scenarios</button>
            </div>
          </>
        )
      ) : game.phase === 'lobby' ? (
        <Lobby {...screen} />
      ) : (
        <Play
          {...screen}
          steps={steps}
          stateAt={stateAt}
          revert={revert}
          branch={branch}
          setNote={(n, text) => p.apply({ type: 'note', n, text })}
          reset={doc.baseline ? () => p.apply({ type: 'reset' }) : null}
          tour={!p.cloud && sessionStorage.getItem(TOUR_KEY) === p.id}
        />
      )}
    </div>
  )
}

function LocalScenario(p: Shared & { id: string; initial: Doc }) {
  const [doc, setDoc] = useState(p.initial)
  const [failed, setFailed] = useState(false)
  const latest = useRef(doc)
  latest.current = doc
  const dirty = useRef(false)

  useEffect(() => {
    if (doc === p.initial) return
    dirty.current = true
    const t = setTimeout(() => {
      setFailed(!saveDoc(p.id, latest.current))
      dirty.current = false
    }, 250)
    return () => clearTimeout(t)
  }, [doc, p.id, p.initial])

  useEffect(() => {
    const flush = () => {
      if (dirty.current) saveDoc(p.id, latest.current)
      dirty.current = false
    }
    window.addEventListener('beforeunload', flush)
    return () => {
      flush()
      window.removeEventListener('beforeunload', flush)
    }
  }, [p.id])

  return (
    <ScenarioView
      {...p}
      cloud={false}
      doc={doc}
      apply={(op) => setDoc((d) => applyOp(d, op))}
      banner={failed ? 'Could not save this scenario. Browser storage is full; export it or delete old scenarios.' : null}
      sync={null}
      persistNow={() => {
        dirty.current = false
      }}
    />
  )
}

function CloudScenario(p: Shared & { id: string; initial: { doc: Doc; seq: number } }) {
  const [doc, setDoc] = useState(p.initial.doc)
  const [state, setState] = useState<SyncState>('live')
  const sync = useRef<Sync | null>(null)

  useEffect(() => {
    const s = new Sync(p.id, p.initial, setDoc, setState)
    sync.current = s
    s.connect()
    return () => {
      s.close()
      sync.current = null
    }
  }, [p.id, p.initial])

  return <ScenarioView {...p} cloud doc={doc} apply={(op) => sync.current?.apply(op)} banner={null} sync={state} />
}

function Missing(p: Shared & { text: string }) {
  return (
    <div className="shell">
      <TopBar admin={p.admin} setAdmin={p.setAdmin} onHome={p.onExit} />
      <div className="empty">
        <h2>Scenario not found</h2>
        <p>{p.text}</p>
        <button onClick={p.onExit}>Back to scenarios</button>
      </div>
    </div>
  )
}

function ScenarioRoute(p: Shared & { id: string; cloud: boolean }) {
  const [local] = useState(() => (p.cloud ? null : loadDoc(p.id)))
  const [remote, setRemote] = useState<{ doc: Doc; seq: number } | null | 'loading'>(p.cloud ? 'loading' : null)

  useEffect(() => {
    if (!p.cloud) return
    let on = true
    openCloud(p.id).then((r) => on && setRemote(r))
    return () => {
      on = false
    }
  }, [p.id, p.cloud])

  if (p.cloud) {
    if (remote === 'loading')
      return (
        <div className="shell">
          <TopBar admin={p.admin} setAdmin={p.setAdmin} onHome={p.onExit} />
          <div className="empty">
            <h2>Opening scenario…</h2>
          </div>
        </div>
      )
    return remote ? <CloudScenario {...p} initial={remote} /> : <Missing {...p} text="It may have been deleted, or the connection failed." />
  }
  return local ? <LocalScenario {...p} initial={local} /> : <Missing {...p} text="It may have been deleted, or it was created in a different browser." />
}

function Gate(p: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | 'loading'>(cloudOn ? 'loading' : null)
  const [member, setMember] = useState<boolean | null>(null)

  useEffect(() => {
    if (!cloudOn) return
    currentSession().then(setSession)
    return onSession(setSession)
  }, [])

  useEffect(() => {
    if (!session || session === 'loading') {
      setMember(null)
      return
    }
    isMember().then(setMember)
  }, [session])

  if (!cloudOn) return <>{p.children}</>
  if (session === 'loading' || (session && member === null)) return <div className="gateWait" />
  if (!session || !member) return <Login refused={!!session && member === false} />
  return <>{p.children}</>
}

export default function App() {
  const [route, setRoute] = useState(readHash)
  const [admin, setAdminState] = useState(() => localStorage.getItem('fireground.admin') !== '0')

  useEffect(() => {
    const onHash = () => setRoute(readHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const setAdmin = (v: boolean) => {
    localStorage.setItem('fireground.admin', v ? '1' : '0')
    setAdminState(v)
  }
  const open = (id: string | null, cloud = false) => {
    location.hash = id ? `#/${cloud ? 'c' : 's'}/${id}` : '#/'
  }
  const shared: Shared = { admin, setAdmin, onExit: () => open(null), onOpen: open }

  return (
    <Gate>
      {route ? (
        <ScenarioRoute key={`${route.cloud}-${route.id}`} {...shared} id={route.id} cloud={route.cloud} />
      ) : (
        <div className="shell">
          <Home admin={admin} setAdmin={setAdmin} onOpen={open} />
        </div>
      )}
    </Gate>
  )
}
