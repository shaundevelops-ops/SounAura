import { useEffect, useState } from 'react'
import {
  ArrowLeft, ArrowRight, Music2, ShieldCheck, Mail, Lock,
  Ticket, Copy, RefreshCw, Users, Clock3, Sparkles,
} from 'lucide-react'
import { login, register, redeemInvite, logout, createInvitation, getAdminDashboard } from '../shared/auth'
import '../styles/auth.css'

type Screen = 'login' | 'register' | 'confirmation' | 'activation' | 'admin'
type Invitation = {
  id: string
  email: string
  status: string
  expires_at: string
  created_at: string
  code?: string
}

type Props = {
  onAuthenticated: () => void
  initialScreen?: Screen
}

export default function AuthScreen({ onAuthenticated, initialScreen = 'login' }: Props) {
  const [screen, setScreen] = useState<Screen>(initialScreen)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [expiresInDays, setExpiresInDays] = useState(7)
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [generatedCode, setGeneratedCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    if (initialScreen !== 'admin') return
    let cancelled = false
    setRefreshing(true)
    getAdminDashboard()
      .then(result => {
        if (!cancelled) setInvitations(result.invitations ?? [])
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load admin centre.')
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false)
      })
    return () => { cancelled = true }
  }, [initialScreen])

  function navigate(next: Screen) {
    setError('')
    setSuccess('')
    setScreen(next)
  }

  async function loadAdminDashboard() {
    setRefreshing(true)
    setError('')
    try {
      const result = await getAdminDashboard()
      setInvitations(result.invitations ?? [])
      setScreen('admin')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin centre.')
    } finally {
      setRefreshing(false)
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true); setError('')
    try {
      await login(email, password)
      // Admin status is verified by the server, not inferred from the UI.
      try {
        const dashboard = await getAdminDashboard()
        if (dashboard.isAdmin) {
          setInvitations(dashboard.invitations ?? [])
          setScreen('admin')
          return
        }
      } catch {
        // A normal tester continues through the beta-license flow.
      }
      onAuthenticated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.')
    } finally {
      setLoading(false)
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true); setError('')
    try {
      const result = await register(email, password)
      if (result.session && result.user?.email_confirmed_at) navigate('activation')
      else navigate('confirmation')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.')
    } finally {
      setLoading(false)
    }
  }

  async function handleActivation(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true); setError('')
    try {
      await redeemInvite(code)
      onAuthenticated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Activation failed.')
    } finally {
      setLoading(false)
    }
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true); setError(''); setSuccess(''); setGeneratedCode('')
    try {
      const invitation = await createInvitation(inviteEmail, expiresInDays)

      if (!invitation.code) {
        throw new Error('Invitation was created, but no invitation code was returned.')
    }

    setGeneratedCode(invitation.code)
    setInvitations(current => [invitation, ...current])
      setSuccess('Invitation created. Copy the code now; it is only shown once.')
      setInviteEmail('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create invitation.')
    } finally {
      setLoading(false)
    }
  }

  async function copyCode(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setSuccess('Invitation code copied.')
    } catch {
      setError('Clipboard access failed. Select and copy the code manually.')
    }
  }

  async function handleSignOut() {
    try {
      await logout()
      setInvitations([])
      setGeneratedCode('')
      navigate('login')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out.')
    }
  }

  const canGoBack = screen !== 'login' && screen !== 'admin' && screen !== 'confirmation'

  return (
    <main className="auth-shell">
      <div className="auth-orb auth-orb-a" />
      <div className="auth-orb auth-orb-b" />
      <section className={`auth-card ${screen === 'admin' ? 'auth-card-wide' : ''}`}>
        <header className="auth-topbar">
          <div className="auth-brand-lockup">
            <div className="auth-logo"><Music2 size={19} /></div>
            <div><strong>sounaura</strong><span>FEEL THE MUSIC. SEE THE ATMOSPHERE.</span></div>
          </div>
          {canGoBack && (
            <button className="auth-back" type="button" onClick={() => navigate('login')} aria-label="Go back">
              <ArrowLeft size={16} /><span>Back</span>
            </button>
          )}
          {screen === 'admin' && (
            <button className="auth-back" type="button" onClick={handleSignOut}>Sign out</button>
          )}
        </header>

        {screen === 'login' && <>
          <div className="auth-heading">
            <div className="auth-eyebrow"><Sparkles size={13} /> YOUR SOUND, YOUR SPACE</div>
            <h1>Welcome back<span>.</span></h1>
            <p>Sign in to continue to your SounAura experience.</p>
          </div>
          <form onSubmit={handleLogin}>
            <label>Email address</label>
            <div className="auth-input"><Mail size={16} /><input type="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} required /></div>
            <label>Password</label>
            <div className="auth-input"><Lock size={16} /><input type="password" placeholder="Your password" value={password} onChange={e => setPassword(e.target.value)} required /></div>
            <button className="auth-submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'} <ArrowRight size={16} /></button>
          </form>
          <p className="auth-switch">New to SounAura? <button type="button" onClick={() => navigate('register')}>Create an account</button></p>
        </>}

        {screen === 'register' && <>
          <div className="auth-heading"><div className="auth-eyebrow"><Sparkles size={13} /> EARLY ACCESS</div><h1>Join the beta<span>.</span></h1><p>Create your SounAura account to get started.</p></div>
          <form onSubmit={handleRegister}>
            <label>Email address</label><div className="auth-input"><Mail size={16} /><input type="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} required /></div>
            <label>Password</label><div className="auth-input"><Lock size={16} /><input type="password" placeholder="At least 8 characters" value={password} onChange={e => setPassword(e.target.value)} minLength={8} required /></div>
            <button className="auth-submit" disabled={loading}>{loading ? 'Creating account…' : 'Create account'} <ArrowRight size={16} /></button>
          </form>
          <p className="auth-switch">Already registered? <button type="button" onClick={() => navigate('login')}>Sign in</button></p>
        </>}

        {screen === 'confirmation' && <div className="auth-message">
          <div className="auth-message-icon"><Mail size={24} /></div><h1>Check your inbox<span>.</span></h1>
          <p>We sent a confirmation link to <strong>{email}</strong>. Verify your email, then return to sign in.</p>
          <button className="auth-submit" onClick={() => navigate('login')}>Back to sign in <ArrowRight size={16} /></button>
        </div>}

        {screen === 'activation' && <>
          <div className="auth-heading"><div className="auth-message-icon"><Ticket size={23} /></div><h1>You're almost in<span>.</span></h1><p>Enter the unique invitation code sent to your email.</p></div>
          <form onSubmit={handleActivation}>
            <label>Invitation code</label><div className="auth-input"><ShieldCheck size={16} /><input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="SA-XXXXXXXX-…" required /></div>
            <button className="auth-submit" disabled={loading}>{loading ? 'Activating…' : 'Activate beta access'} <ArrowRight size={16} /></button>
          </form>
        </>}

        {screen === 'admin' && <>
          <div className="admin-heading">
            <div><div className="auth-eyebrow"><ShieldCheck size={13} /> ADMINISTRATOR ACCESS</div><h1>Beta control<span>.</span></h1><p>Manage invitations for the SounAura beta programme.</p></div>
            <div className="admin-count"><Users size={17}/><strong>{invitations.length}</strong><span>INVITES</span></div>
          </div>
          <form className="admin-invite-form" onSubmit={handleCreateInvite}>
            <div className="admin-form-title"><Ticket size={16}/><strong>Create invitation</strong></div>
            <label>Tester email</label>
            <div className="auth-input"><Mail size={16}/><input type="email" placeholder="tester@example.com" value={inviteEmail} onChange={e => setInviteEmail(e.target.value)} required /></div>
            <div className="admin-form-row">
              <div><label>Valid for</label><select value={expiresInDays} onChange={e => setExpiresInDays(Number(e.target.value))}><option value={1}>1 day</option><option value={3}>3 days</option><option value={7}>7 days</option><option value={14}>14 days</option><option value={30}>30 days</option></select></div>
              <button className="auth-submit" disabled={loading}>{loading ? 'Generating…' : 'Generate invite'} <ArrowRight size={15}/></button>
            </div>
          </form>
          {generatedCode && <div className="generated-code"><div><span>NEW INVITATION CODE</span><strong>{generatedCode}</strong></div><button type="button" onClick={() => void copyCode(generatedCode)} aria-label="Copy invitation code"><Copy size={17}/></button></div>}
          <div className="admin-list-head"><strong>Recent invitations</strong><button type="button" onClick={() => void loadAdminDashboard()} disabled={refreshing}><RefreshCw size={14}/> {refreshing ? 'Refreshing' : 'Refresh'}</button></div>
          <div className="admin-invite-list">
            {invitations.length === 0 ? <div className="admin-empty">No invitations yet. Create your first one above.</div> : invitations.map(invite => <div className="admin-invite-item" key={invite.id}><div className="admin-invite-avatar"><Mail size={15}/></div><div className="admin-invite-details"><strong>{invite.email}</strong><span><Clock3 size={11}/> Expires {new Date(invite.expires_at).toLocaleDateString()}</span></div><em className={`invite-status status-${invite.status}`}>{invite.status}</em></div>)}
          </div>
        </>}

        {error && <div className="auth-error" role="alert">{error}</div>}
        {success && <div className="auth-success" role="status">{success}</div>}
        <footer className="auth-footer"><ShieldCheck size={13}/> SECURE BETA ACCESS <i/> SOUNAURA</footer>
      </section>
    </main>
  )
}
