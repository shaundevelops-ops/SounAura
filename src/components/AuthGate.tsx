import { useCallback, useEffect, useState, type ReactNode } from 'react'
import AuthScreen from './AuthScreen'
import {
  getCurrentSession,
  validateLicense,
  logout,
  getAdminDashboard,
} from '../shared/auth'

type GateState = 'loading' | 'auth' | 'activation' | 'player' | 'retry' | 'license' | 'admin'

export default function AuthGate({
  children,
}: {
  children: ReactNode
}) {
  const [state, setState] = useState<GateState>('loading')
  const [error, setError] = useState('')

  const checkAccess = useCallback(async () => {
    setState('loading')
    setError('')

    try {
      const session = await getCurrentSession()

      if (!session) {
        setState('auth')
        return
      }

      if (!session.user.email_confirmed_at) {
        await logout()
        setError('Please confirm your email address before continuing.')
        setState('auth')
        return
      }

      // Administrators can access the invitation centre without consuming a beta license.
      try {
        const admin = await getAdminDashboard()
        if (admin.isAdmin) {
          setState('admin')
          return
        }
      } catch {
        // A failed admin lookup must not grant privileges; continue normal license validation.
      }

      const result = await validateLicense()

      if (result.valid) {
        setState('player')
        return
      }

      if (result.reason === 'NO_LICENSE') {
        setState('activation')
        return
      }

      if (result.reason === 'EXPIRED' || result.reason === 'REVOKED') {
        setError(
          result.reason === 'EXPIRED'
            ? 'Your SounAura beta license has expired. Please contact the beta administrator.'
            : 'Your SounAura beta license has been revoked. Please contact the beta administrator.',
        )
        setState('license')
        return
      }

      throw new Error('The licensing service returned an unexpected response.')
    } catch (err) {
      console.error('[SOUNAURA AUTH] Access check failed:', err)
      setError(
        err instanceof Error
          ? `${err.message} Check your connection and retry.`
          : 'Unable to verify beta access. Check your connection and retry.',
      )
      setState('retry')
    }
  }, [])

  useEffect(() => {
    void checkAccess()
  }, [checkAccess])

  async function handleSignOut() {
    try {
      await logout()
      setError('')
      setState('auth')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out.')
    }
  }

  if (state === 'loading') {
    return (
      <div className="auth-loading">
        <div className="auth-spinner" />
        <p>Preparing your SounAura experience...</p>
      </div>
    )
  }

  if (state === 'auth') {
    return (
      <>
        <AuthScreen onAuthenticated={() => void checkAccess()} />
        {error && <div className="gate-error">{error}</div>}
      </>
    )
  }

  if (state === 'admin') {
    return <AuthScreen onAuthenticated={() => void checkAccess()} initialScreen="admin" />
  }

  if (state === 'activation') {
    return (
      <AuthScreen
        onAuthenticated={() => void checkAccess()}
        initialScreen="activation"
      />
    )
  }

  if (state === 'retry') {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <div className="auth-heading">
            <h1>Can't verify access.</h1>
            <p>{error}</p>
          </div>
          <button className="auth-submit" onClick={() => void checkAccess()}>
            Retry verification
          </button>
          <button className="auth-secondary" onClick={() => void handleSignOut()}>
            Sign out
          </button>
        </section>
      </main>
    )
  }

  if (state === 'license') {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <div className="auth-heading">
            <h1>Beta access unavailable.</h1>
            <p>{error}</p>
          </div>
          <button className="auth-submit" onClick={() => void checkAccess()}>
            Check again
          </button>
          <button className="auth-secondary" onClick={() => void handleSignOut()}>
            Sign out
          </button>
        </section>
      </main>
    )
  }

  return <>{children}</>
}
