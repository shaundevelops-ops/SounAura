import React, { useCallback, useEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom/client'
import AuthGate from './components/AuthGate'
import { getCurrentSession, logout } from './shared/auth'
import './styles/auth.css'

function Authenticated() {
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const completed = useRef(false)
  const inFlight = useRef(false)

  const finishAuthentication = useCallback(async () => {
    if (completed.current || inFlight.current) return

    inFlight.current = true
    completed.current = true
    setWorking(true)
    setError('')

    try {
      const session = await getCurrentSession()

      if (!session?.access_token) {
        throw new Error('No authenticated session found. Please sign in again.')
      }

      const result = await window.sounauraAuth.complete(session.access_token)

      if (!result.ok) {
        if (result.code === 'INVALID_SESSION' || result.code === 'EMAIL_UNCONFIRMED') {
          await logout()
          window.location.reload()
          return
        }
        completed.current = false
        setError(result.message)
        return
      }

      setError('')
    } catch (err) {
      completed.current = false
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to complete authentication.',
      )
    } finally {
      inFlight.current = false
      setWorking(false)
    }
  }, [])

  useEffect(() => {
    void finishAuthentication()
  }, [finishAuthentication])

  return (
    <div className="auth-loading">
      <div className="auth-spinner" />
      <p>
        {error || (working
          ? 'Verifying your SounAura beta access...'
          : 'Authentication successful. Launching SounAura...')}
      </p>
      {error && (
        <button
          className="auth-submit"
          onClick={() => void finishAuthentication()}
          disabled={working}
        >
          Retry verification
        </button>
      )}
    </div>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthGate>
      <Authenticated />
    </AuthGate>
  </React.StrictMode>,
)
