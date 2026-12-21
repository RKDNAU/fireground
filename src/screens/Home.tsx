import { useEffect, useRef, useState } from 'react'
import { cloudOn, createCloud, createCloudGame, deleteCloud, duplicateCloud, listCloud, pushOp, signOut, watchCloud } from '../cloud'
import { createGame, reduce } from '../engine/game'
import type { Game } from '../engine/types'
import { createScenario, deleteScenario, duplicateScenario, listEntries, loadDoc, rebuildOnRealTerrain, resetScenario, type Entry } from '../store'
import { PHASE_LABEL, TopBar, ask } from '../ui'
import { TOUR_KEY, TOUR_SEED, TOUR_TITLE } from './Tour'

interface Props {
  admin: boolean
  setAdmin: (v: boolean) => void
  onOpen: (id: string, cloud?: boolean) => void
}

const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function openLabel(e: Entry, admin: boolean) {
  if (e.phase === 'setup') return admin ? 'Continue setup' : 'Being prepared'
  if (e.phase === 'lobby') return 'Enter briefing room'
  if (e.phase === 'ended') return 'Review'
  return `Rejoin at turn ${e.turn}`
}


export function Home({ admin, setAdmin, onOpen }: Props) {
  const [locals, setLocals] = useState(listEntries)
  const [shared, setShared] = useState<Entry[] | null | 'loading'>(cloudOn ? 'loading' : [])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const refreshLocal = () => setLocals(listEntries())
  const refreshShared = () => {
    if (cloudOn) listCloud().then(setShared)
  }

  useEffect(() => {
    const spent = listEntries().filter((e) => e.title === TOUR_TITLE)
    if (!spent.length) return
    for (const e of spent) deleteScenario(e.id)
    refreshLocal()
  }, [])

  useEffect(() => {
    if (!cloudOn) return
    refreshShared()
    return watchCloud(refreshShared)
  }, [])

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await task()
    } finally {
      setBusy(false)
    }
  }

  const create = (game: Game) =>
    run(async () => {
      if (cloudOn) {
        const id = await createCloudGame(game)
        if (id) onOpen(id, true)
        else setNote('Could not create the scenario. Check the connection and try again.')
        return
      }
      const id = createScenario(game)
      if (id) onOpen(id)
      else setNote('Could not create the scenario. Browser storage is full.')
    })

  const importFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const game = JSON.parse(await file.text()) as Game
      if (game.version !== 2 || !game.cells) throw new Error('version')
      await create(game)
    } catch {
      setNote('That file is not a Fireground scenario.')
    }
  }

  const upload = (e: Entry) =>
    run(async () => {
      const doc = loadDoc(e.id)
      const id = doc ? await createCloud(doc) : null
      setNote(id ? `"${e.title || 'Untitled scenario'}" is now shared. The copy on this device is untouched; delete it once you are happy.` : 'Could not share that scenario. Check the connection and try again.')
      refreshShared()
    })

  const guided = () => {
    let game = reduce(createGame(), { type: 'demo' })
    game.seed = TOUR_SEED
    game.mission.title = TOUR_TITLE
    game = reduce(reduce(game, { type: 'publish' }), { type: 'start' })
    const id = createScenario(game)
    if (!id) return
    sessionStorage.setItem(TOUR_KEY, id)
    onOpen(id)
  }

  const deviceList = locals.filter((e) => e.title !== TOUR_TITLE)
  const sharedList = shared === 'loading' || shared === null ? [] : shared
  const main = cloudOn ? sharedList : deviceList
  const visible = admin ? main : main.filter((e) => e.phase !== 'setup')
  const hidden = main.length - visible.length
  const name = (e: Entry) => e.title || 'Untitled scenario'

  const card = (e: Entry) => (
    <article key={`${e.cloud ? 'c' : 'l'}-${e.id}`} className="scenario">
      <div className="thumb">{e.thumb && <img src={e.thumb} alt="" />}</div>
      <div className="body">
        <div className="row1">
          <h2>{name(e)}</h2>
          <span className={`status ${e.phase}`}>{PHASE_LABEL[e.phase]}</span>
        </div>
        <p className="where">
          {e.location || 'No location set'} · {e.type}
        </p>
        <p className="meta">
          {((e.cols * e.cellM) / 1000).toFixed(1)} × {((e.rows * e.cellM * 0.866) / 1000).toFixed(1)} km · {e.teams} team{e.teams === 1 ? '' : 's'} · {e.units} unit
          {e.units === 1 ? '' : 's'}
          {e.players ? ` · ${e.players} joined` : ''}
        </p>
        <p className="meta">Updated {when(e.updatedAt)}</p>
        {!e.cloud && e.location === 'Demo district' && (
          <p className="groundWarn">
            Invented ground: does not match the map.
            {admin && (
              <button
                onClick={() =>
                  ask(`Rebuild "${name(e)}"?`, 'The scenario is rebuilt on real Jindabyne ground. It restarts from turn 1 and its decision log is cleared.', 'Rebuild', () => {
                    rebuildOnRealTerrain(e.id)
                    refreshLocal()
                  })
                }
              >
                Rebuild on real terrain
              </button>
            )}
          </p>
        )}
        <div className="actions">
          <button className="primary" disabled={e.phase === 'setup' && !admin} onClick={() => onOpen(e.id, !!e.cloud)}>
            {openLabel(e, admin)}
          </button>
          {admin && cloudOn && !e.cloud && (
            <button disabled={busy} onClick={() => upload(e)}>
              Share online
            </button>
          )}
          {admin && (
            <>
              <button
                disabled={busy}
                onClick={() =>
                  e.cloud
                    ? run(async () => {
                        await duplicateCloud(e.id)
                        refreshShared()
                      })
                    : (duplicateScenario(e.id), refreshLocal())
                }
              >
                Duplicate
              </button>
              {e.hasBaseline && e.phase !== 'setup' && e.phase !== 'lobby' && (
                <button
                  disabled={busy}
                  onClick={() =>
                    ask(`Reset "${name(e)}"?`, e.cloud ? 'It goes back to the briefing room for everyone. Progress in the current run is lost.' : 'It goes back to the briefing room. Progress in the current run is lost.', 'Reset', () => {
                      if (e.cloud) void run(() => pushOp(e.id, { type: 'reset' }))
                      else {
                        resetScenario(e.id)
                        refreshLocal()
                      }
                    })
                  }
                >
                  Reset
                </button>
              )}
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  ask(
                    `Delete "${name(e)}"?`,
                    e.cloud ? 'The scenario and its decision log are removed for everyone. This cannot be undone.' : 'The copy on this device and its decision log are removed. This cannot be undone.',
                    'Delete',
                    () => {
                      if (e.cloud)
                        void run(async () => {
                          await deleteCloud(e.id)
                          refreshShared()
                        })
                      else {
                        deleteScenario(e.id)
                        refreshLocal()
                      }
                    },
                    true,
                  )
                }
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  )

  return (
    <>
      <TopBar admin={admin} setAdmin={setAdmin}>
        {cloudOn && <button onClick={() => void signOut()}>Sign out</button>}
      </TopBar>
      <main className="home">
        <div className="homeHead">
          <div>
            <h1>Scenarios</h1>
            <p>{admin ? 'Build a mission, open it for the teams to join, then commence.' : 'Pick a mission that is open to join.'}</p>
          </div>
          <div className="actions">
            <button className="tourStart" onClick={guided} title="The system plays a first turn and explains each step. About 3 minutes.">
              ▶ Guided demo
            </button>
            {admin && (
              <>
                <button className="primary" disabled={busy} onClick={() => create(createGame())}>
                  New scenario
                </button>
                <button disabled={busy} onClick={() => create(reduce(createGame(), { type: 'demo' }))}>
                  Add demo scenario
                </button>
                <button disabled={busy} onClick={() => fileRef.current?.click()}>
                  Import file
                </button>
                <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => importFile(e.target.files?.[0])} />
              </>
            )}
          </div>
        </div>
        {note && <p className="note">{note}</p>}
        {shared === null && <p className="note">Could not load the shared scenarios. Check the connection and reload.</p>}

        {shared === 'loading' ? (
          <div className="empty">
            <h2>Loading scenarios…</h2>
          </div>
        ) : (
          !visible.length && (
            <div className="empty">
              <h2>{admin ? 'No scenarios yet' : 'Nothing is open to join yet'}</h2>
              <p>
                {admin
                  ? 'Create a scenario to choose the location, mission, equipment and conditions. The demo is a quick way to see a finished one.'
                  : hidden
                    ? `${hidden} scenario${hidden === 1 ? ' is' : 's are'} still being prepared by the admin.`
                    : 'Ask the admin to set one up.'}
              </p>
            </div>
          )
        )}

        <div className="cardsGrid">{visible.map(card)}</div>

        {cloudOn && admin && deviceList.length > 0 && (
          <>
            <h2 className="homeSection">On this device only</h2>
            <p className="homeSectionNote">Saved in this browser before scenarios went online. Other players cannot see these until you share them.</p>
            <div className="cardsGrid">{deviceList.map(card)}</div>
          </>
        )}
      </main>
    </>
  )
}
