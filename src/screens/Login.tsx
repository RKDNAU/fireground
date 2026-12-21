import { useState } from 'react'
import { signIn, signOut } from '../cloud'

export function Login(p: { refused: boolean }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!password || busy) return
    setBusy(true)
    setError('')
    const why = await signIn(password)
    setBusy(false)
    if (why) setError(why)
    else setPassword('')
  }

  return (
    <div className="login">
      <div className="loginBand" />
      <form
        className="loginCard"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p className="loginMark">
          <span className="hexmark" />
          Fireground
        </p>
        <h1>Restricted exercise</h1>
        {p.refused ? (
          <>
            <p>This login works, but it has not been given access to the scenarios yet.</p>
            <button type="button" onClick={() => void signOut()}>
              Sign out
            </button>
          </>
        ) : (
          <>
            <p>Enter the exercise password to see the scenarios.</p>
            <input type="password" autoFocus autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Password" />
            {error && <p className="loginError">{error}</p>}
            <button className="primary" type="submit" disabled={!password || busy}>
              {busy ? 'Checking…' : 'Enter'}
            </button>
          </>
        )}
      </form>
      <div className="loginBand bottom" />
    </div>
  )
}
