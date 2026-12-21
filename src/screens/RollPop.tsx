import { useEffect, useMemo, useState } from 'react'
import type { Mod, Roll } from '../engine/types'
import { Die } from '../ui'

export const OUTCOME = { crit: 'Critical success', success: 'Success', fail: 'Failed', fumble: 'Mishap' }

const ROLL_MS = 1750
const REST: Record<number, [number, number]> = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] }
const IDLE = ['rotateX(-24deg) rotateY(-34deg) rotateZ(0deg)', 'rotateX(-24deg) rotateY(28deg) rotateZ(0deg)']
const SIDES = [1, 2, 3, 4, 5, 6]

export interface RollAsk {
  unitName: string
  action: string
  where: string
  tn: number
  mods: Mod[]
  chance: number
}

const signed = (m: Mod) => `${m.value > 0 ? '+' : '−'} ${Math.abs(m.value)} ${m.label.toLowerCase()}`

function Cube({ n, i, still }: { n: number; i: number; still: boolean }) {
  const rest = REST[n]
  const turn = rest ? `rotateX(${rest[0] + 360 * (3 + i)}deg) rotateY(${rest[1] - 360 * (3 - i)}deg) rotateZ(${i ? -720 : 360}deg)` : IDLE[i]
  return (
    <span className={`dieScene d${i}${rest && !still ? ' thrown' : ''}`} aria-hidden="true">
      <span className="dieHop">
        <span className="cube" style={{ transform: turn, transition: still ? 'none' : undefined }}>
          {SIDES.map((k) => (
            <span key={k} className={`cubeFace f${k}`}>
              <Die n={k} />
            </span>
          ))}
        </span>
      </span>
    </span>
  )
}

export function RollPop(p: { ask: RollAsk | null; roll: Roll | null; onRoll: () => void; onCancel: () => void; onClose: () => void }) {
  const { ask, roll } = p
  const still = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])
  const [settled, setSettled] = useState(false)
  const sig = roll ? `${roll.dice.join('+')}=${roll.total}` : ''

  useEffect(() => {
    if (!sig) return
    if (still) {
      setSettled(true)
      return
    }
    setSettled(false)
    const stop = setTimeout(() => setSettled(true), ROLL_MS)
    return () => clearTimeout(stop)
  }, [sig, still])

  const info = roll ?? ask
  if (!info) return null
  const done = !!roll && settled
  const rolling = !!roll && !settled

  return (
    <div
      className={`rollPop ${done ? roll.outcome : ''}`}
      role="dialog"
      aria-label="Dice roll"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || rolling) return
        if (roll) p.onClose()
        else p.onCancel()
      }}
    >
      <small>
        {info.unitName} · {info.action}
      </small>
      <div className="rollDice" role="img" aria-label={done ? `Rolled ${roll.dice[0]} and ${roll.dice[1]}` : 'Two dice'}>
        <Cube n={roll ? roll.dice[0] : 0} i={0} still={still} />
        <Cube n={roll ? roll.dice[1] : 0} i={1} still={still} />
        <div className="rollSum" key={done ? 'total' : 'need'}>
          {done ? (
            <>
              <b>{roll.total}</b>
              <span>needed {roll.tn}+</span>
            </>
          ) : (
            <>
              <b>{info.tn}+</b>
              <span>needed on two dice</span>
            </>
          )}
        </div>
      </div>
      {done ? (
        <>
          <p className="rollMath">
            Rolled {roll.dice[0]} + {roll.dice[1]}
            {roll.mods.map((m) => ` ${signed(m)}`).join('')} = {roll.total}
          </p>
          <h2>{OUTCOME[roll.outcome]}</h2>
          <p className="rollResult">{roll.result.charAt(0).toUpperCase() + roll.result.slice(1)}.</p>
          <button autoFocus onClick={p.onClose}>
            Continue
          </button>
        </>
      ) : rolling ? (
        <p className="rollMath">Rolling…</p>
      ) : (
        ask && (
          <>
            <p className="rollMath">
              {ask.where} · {Math.round(ask.chance * 100)}% chance
            </p>
            <p className="rollResult">{ask.mods.length ? `Modifiers: ${ask.mods.map(signed).join(', ')}.` : 'No modifiers on this roll.'}</p>
            <div className="rollButtons">
              <button className="go" autoFocus onClick={p.onRoll}>
                Roll the dice
              </button>
              <button onClick={p.onCancel}>Cancel</button>
            </div>
          </>
        )
      )}
    </div>
  )
}
