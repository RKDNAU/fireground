import type { Bulletin } from '../engine/types'

export function Sitrep({ bulletin, blind }: { bulletin: Bulletin; blind: boolean }) {
  const shown = bulletin.sections.filter((s) => !blind || s.open)
  return (
    <div className="sitrepBody">
      {blind && <p className="sitrepHeld">Fire movement and losses are held by command. Ask over the radio.</p>}
      {shown.map((s) => (
        <section key={s.head}>
          <h4 className={s.tone}>{s.head}</h4>
          {s.lines.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </section>
      ))}
    </div>
  )
}
