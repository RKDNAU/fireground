import { createClient, type Session } from '@supabase/supabase-js'
import { applyOp, entryOf, newDoc, setupCopy, upgrade, type Doc, type Entry, type Op } from './doc'
import type { Game } from './engine/types'
import { newId } from './store'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const login = import.meta.env.VITE_FG_LOGIN as string | undefined

export const sb = url && anon ? createClient(url, anon, { auth: { persistSession: true, storageKey: 'fireground.auth' } }) : null
export const cloudOn = sb !== null

const DEVICE_KEY = 'fireground.device'
export const device = (() => {
  let d = localStorage.getItem(DEVICE_KEY)
  if (!d) {
    d = newId()
    localStorage.setItem(DEVICE_KEY, d)
  }
  return d
})()

const SNAP_EVERY = 20

export async function currentSession(): Promise<Session | null> {
  if (!sb) return null
  const { data } = await sb.auth.getSession()
  return data.session
}

export function onSession(cb: (s: Session | null) => void) {
  if (!sb) return () => undefined
  const { data } = sb.auth.onAuthStateChange((_e, s) => cb(s))
  return () => data.subscription.unsubscribe()
}

export async function signIn(password: string): Promise<string | null> {
  if (!sb || !login) return 'This copy of Fireground has no shared login set.'
  const { error } = await sb.auth.signInWithPassword({ email: login, password })
  if (!error) return null
  if (/invalid/i.test(error.message)) return 'Wrong password.'
  if (/fetch|network/i.test(error.message)) return 'Could not reach the server. Check the connection and try again.'
  return error.message
}

export async function signOut() {
  await sb?.auth.signOut()
}

export async function isMember(): Promise<boolean> {
  if (!sb) return false
  const { data } = await sb.from('fg_members').select('user_id').limit(1)
  return !!data?.length
}

export async function listCloud(): Promise<Entry[] | null> {
  if (!sb) return []
  const { data, error } = await sb.from('fg_index').select('entry')
  if (error) return null
  return (data as { entry: Entry }[]).map((r) => ({ ...r.entry, cloud: true })).sort((a, b) => b.updatedAt - a.updatedAt)
}

export function watchCloud(cb: () => void) {
  if (!sb) return () => undefined
  const ch = sb
    .channel(`fg-index-${newId()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'fg_index' }, cb)
    .subscribe()
  return () => {
    sb.removeChannel(ch)
  }
}

export async function createCloud(doc: Doc): Promise<string | null> {
  if (!sb) return null
  const id = newId()
  const entry = entryOf(id, doc.game, doc.baseline !== null)
  const a = await sb.from('fg_index').insert({ id, entry })
  if (a.error) return null
  const b = await sb.from('fg_scenarios').insert({ id, game: doc.game, steps: doc.steps, base: doc.base, baseline: doc.baseline, rev: 0 })
  if (b.error) {
    await sb.from('fg_index').delete().eq('id', id)
    return null
  }
  return id
}

export const createCloudGame = (game: Game) => createCloud(newDoc(game))

export async function deleteCloud(id: string) {
  await sb?.from('fg_index').delete().eq('id', id)
}

interface Row {
  op: Op
  seq: number
}

async function opsAfter(id: string, seq: number): Promise<Row[] | null> {
  if (!sb) return null
  const { data, error } = await sb.from('fg_ops').select('seq, op').eq('scenario_id', id).gt('seq', seq).order('seq')
  return error ? null : (data as Row[])
}

export async function openCloud(id: string): Promise<{ doc: Doc; seq: number } | null> {
  if (!sb) return null
  const { data, error } = await sb.from('fg_scenarios').select('game, steps, base, baseline, rev').eq('id', id).maybeSingle()
  if (error || !data) return null
  const game = upgrade(data.game as Game)
  if (!game) return null
  let doc: Doc = { game, steps: data.steps ?? [], base: upgrade(data.base as Game | null), baseline: upgrade(data.baseline as Game | null) }
  let seq = data.rev as number
  const rows = await opsAfter(id, seq)
  if (!rows) return null
  for (const r of rows) {
    doc = applyOp(doc, r.op)
    seq = r.seq
  }
  return { doc, seq }
}

export async function pushOp(id: string, op: Op) {
  if (!sb) return false
  for (let i = 0; i < 5; i++) {
    const { data } = await sb.from('fg_ops').select('seq').eq('scenario_id', id).order('seq', { ascending: false }).limit(1)
    const snap = await sb.from('fg_scenarios').select('rev').eq('id', id).maybeSingle()
    const seq = Math.max(data?.[0]?.seq ?? 0, (snap.data?.rev as number | undefined) ?? 0) + 1
    const { error } = await sb.from('fg_ops').insert({ scenario_id: id, seq, op, device })
    if (!error) {
      const opened = await openCloud(id)
      if (opened) await sb.from('fg_index').update({ entry: entryOf(id, opened.doc.game, opened.doc.baseline !== null), updated_at: new Date().toISOString() }).eq('id', id)
      return true
    }
    if (error.code !== '23505') return false
  }
  return false
}

export async function duplicateCloud(id: string) {
  const opened = await openCloud(id)
  return opened ? createCloudGame(setupCopy(opened.doc)) : null
}

export type SyncState = 'live' | 'saving' | 'offline'

export class Sync {
  private confirmed: Doc
  private seq: number
  private pending: Op[] = []
  private chain: Promise<void> = Promise.resolve()
  private channel: ReturnType<NonNullable<typeof sb>['channel']> | null = null
  private timer = 0
  private entryTimer = 0
  private closed = false
  private sinceSnap = 0
  state: SyncState = 'live'

  constructor(
    private id: string,
    start: { doc: Doc; seq: number },
    private show: (doc: Doc) => void,
    private status: (s: SyncState) => void,
  ) {
    this.confirmed = start.doc
    this.seq = start.seq
  }

  connect() {
    if (!sb) return
    this.channel = sb
      .channel(`fg-ops-${this.id}-${newId()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'fg_ops', filter: `scenario_id=eq.${this.id}` }, () => this.poke())
      .subscribe((s) => {
        if (s === 'SUBSCRIBED') this.poke()
      })
    this.timer = window.setInterval(() => this.poke(), 15000)
    window.addEventListener('focus', this.poke)
  }

  close() {
    this.closed = true
    if (this.channel) sb?.removeChannel(this.channel)
    clearInterval(this.timer)
    window.removeEventListener('focus', this.poke)
    if (this.entryTimer) {
      clearTimeout(this.entryTimer)
      this.writeEntry()
    }
    this.queue(() => this.snapshot(true))
  }

  private queue(task: () => Promise<void>) {
    this.chain = this.chain.then(task).catch(() => this.setState('offline'))
  }

  private setState(s: SyncState) {
    if (this.state === s) return
    this.state = s
    this.status(s)
  }

  private view() {
    return this.pending.reduce(applyOp, this.confirmed)
  }

  poke = () => {
    this.queue(async () => {
      if (await this.catchUp()) this.show(this.view())
    })
  }

  apply(op: Op) {
    const before = this.view()
    const after = applyOp(before, op)
    if (after === before) return
    this.pending.push(op)
    this.show(after)
    this.setState('saving')
    this.queue(() => this.flush())
  }

  private async catchUp() {
    const rows = await opsAfter(this.id, this.seq)
    if (!rows) throw new Error('offline')
    for (const r of rows) {
      if (r.seq !== this.seq + 1) break
      this.confirmed = applyOp(this.confirmed, r.op)
      this.seq = r.seq
      this.sinceSnap++
    }
    if (!this.pending.length) this.setState('live')
    return rows.length > 0
  }

  private async flush() {
    if (!sb) return
    while (this.pending.length) {
      const op = this.pending[0]
      const { error } = await sb.from('fg_ops').insert({ scenario_id: this.id, seq: this.seq + 1, op, device })
      if (error && error.code === '23505') {
        await this.catchUp()
        if (!this.closed) this.show(this.view())
        continue
      }
      if (error) throw new Error(error.message)
      this.confirmed = applyOp(this.confirmed, op)
      this.seq++
      this.sinceSnap++
      this.pending.shift()
      if (this.seq % SNAP_EVERY === 0) await this.snapshot(false)
    }
    this.setState('live')
    this.scheduleEntry()
  }

  private async snapshot(onlyIfBehind: boolean) {
    if (!sb || this.pending.length || (onlyIfBehind && this.sinceSnap === 0)) return
    const d = this.confirmed
    const { error } = await sb.from('fg_scenarios').update({ game: d.game, steps: d.steps, base: d.base, baseline: d.baseline, rev: this.seq }).eq('id', this.id).lt('rev', this.seq)
    if (!error) this.sinceSnap = 0
  }

  private scheduleEntry() {
    clearTimeout(this.entryTimer)
    this.entryTimer = window.setTimeout(() => this.writeEntry(), 1500)
  }

  private writeEntry() {
    this.entryTimer = 0
    const d = this.confirmed
    void sb?.from('fg_index').update({ entry: entryOf(this.id, d.game, d.baseline !== null), updated_at: new Date().toISOString() }).eq('id', this.id)
  }
}
