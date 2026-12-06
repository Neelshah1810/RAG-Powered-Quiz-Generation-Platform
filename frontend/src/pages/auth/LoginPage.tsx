// ============================================================
// Academix AI — Login Page
// Password sign-in, passwordless email-code sign-in, and password reset.
// Codes are emailed by the backend (Resend) and verified with Supabase.
// ============================================================
import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { ArrowLeft, Eye, EyeOff, Mail, KeyRound, Loader2 } from 'lucide-react'
import BrandLogo from '@/components/common/BrandLogo'
import api, { toastApiError } from '@/lib/api'
import toast from 'react-hot-toast'

type Mode = 'password' | 'code' | 'forgot'
const RESEND_COOLDOWN = 45
const MIN_PASSWORD = 8

export default function LoginPage() {
  const { signIn, signInWithCode, resetPasswordWithCode, user, isLoading } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const initialMode = (params.get('mode') === 'code' || params.get('mode') === 'forgot') ? params.get('mode') as Mode : 'password'

  const [mode, setMode] = useState<Mode>(initialMode)
  const [email, setEmail] = useState(params.get('email') || '')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [code, setCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown(c => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  // Already signed in (e.g. opened /login in a new tab): go straight in.
  // Held back while a submit is running so a password reset can finish first.
  if (!isLoading && user && !loading) return <Navigate to="/dashboard" replace />

  const switchMode = (next: Mode) => {
    setMode(next)
    setCode('')
    setCodeSent(false)
    setNewPassword('')
    setConfirmPassword('')
  }

  const sendCode = async () => {
    if (!email.trim()) { toast.error('Enter your email first'); return }
    setSending(true)
    try {
      await api.post(mode === 'forgot' ? '/auth/password-reset' : '/auth/email-code', { email: email.trim() })
      setCodeSent(true)
      setCooldown(RESEND_COOLDOWN)
      toast.success('Code sent. Check your inbox (and spam folder).')
    } catch (err) {
      toastApiError(err, 'Could not send the code')
    } finally {
      setSending(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (mode !== 'password' && !codeSent) { await sendCode(); return }
    if (mode === 'forgot') {
      if (newPassword.length < MIN_PASSWORD) { toast.error(`Password must be at least ${MIN_PASSWORD} characters`); return }
      if (newPassword !== confirmPassword) { toast.error('The two passwords do not match'); return }
    }
    setLoading(true)
    try {
      if (mode === 'password') {
        await signIn(email, password)
        toast.success('Welcome back!')
      } else if (mode === 'code') {
        await signInWithCode(email, code)
        toast.success('Welcome back!')
      } else {
        await resetPasswordWithCode(email, code, newPassword)
        toast.success('Password updated. You are signed in.')
      }
      navigate('/dashboard')
    } catch (err: any) {
      toast.error(err?.message || 'Something went wrong')
    } finally {
      setLoading(false)
    }
  }

  const heading = mode === 'password' ? null
    : mode === 'code' ? { title: 'Sign in with an email code', sub: codeSent ? `Enter the code we sent to ${email.trim()}.` : "We'll email you a one-time code. No password needed." }
    : { title: 'Reset your password', sub: codeSent ? `Enter the code we sent to ${email.trim()} and choose a new password.` : "We'll email you a code to reset your password." }

  const submitLabel = mode === 'password' ? (loading ? 'Signing in…' : 'Sign in')
    : !codeSent ? (sending ? 'Sending code…' : 'Send code')
    : mode === 'code' ? (loading ? 'Signing in…' : 'Sign in')
    : (loading ? 'Saving…' : 'Reset password & sign in')

  return (
    <div className="login-page">
      <div className="card login-card">
        <div className="login-brand">
          <BrandLogo size={mode === 'password' ? 110 : 72} />
          <h1>Academix AI</h1>
        </div>
        <p className="text-muted" style={{ marginBottom: heading ? 20 : 32 }}>
          SESTECH · School of Emerging Science and Technology
        </p>

        {heading && (
          <div className="login-heading">
            <button type="button" className="btn btn-ghost btn-sm login-back" onClick={() => switchMode('password')}>
              <ArrowLeft size={15} /> Back
            </button>
            <h2>{heading.title}</h2>
            <p className="text-muted">{heading.sub}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="login-form">
          <div className="input-group">
            <label className="input-label" htmlFor="login-email">Email</label>
            <input
              id="login-email"
              className="input"
              type="email"
              placeholder="you@college.edu"
              value={email}
              onChange={(e) => { setEmail(e.target.value); if (codeSent) setCodeSent(false) }}
              required
              autoFocus={!email}
              autoComplete="email"
            />
          </div>

          {mode === 'password' && (
            <div className="input-group" style={{ position: 'relative' }}>
              <div className="login-label-row">
                <label className="input-label" htmlFor="login-password">Password</label>
                <button type="button" className="login-link" onClick={() => switchMode('forgot')}>Forgot password?</button>
              </div>
              <input
                id="login-password"
                className="input"
                type={showPw ? 'text' : 'password'}
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoFocus={!!email}
                autoComplete="current-password"
                style={{ paddingRight: 42 }}
              />
              <button type="button" onClick={() => setShowPw(!showPw)} className="btn btn-ghost btn-icon login-eye"
                aria-label={showPw ? 'Hide password' : 'Show password'}>
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          )}

          {mode !== 'password' && codeSent && (
            <>
              <div className="input-group">
                <div className="login-label-row">
                  <label className="input-label" htmlFor="login-code">Code from your email</label>
                  <button type="button" className="login-link" onClick={() => void sendCode()} disabled={cooldown > 0 || sending}>
                    {cooldown > 0 ? `Resend in ${cooldown}s` : sending ? 'Sending…' : 'Resend code'}
                  </button>
                </div>
                <input
                  id="login-code"
                  className="input login-code-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="••••••••"
                  maxLength={10}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  required
                  autoFocus
                />
              </div>
              {mode === 'forgot' && (
                <>
                  <div className="input-group">
                    <label className="input-label" htmlFor="login-new">New password</label>
                    <input id="login-new" className="input" type={showPw ? 'text' : 'password'} autoComplete="new-password"
                      placeholder={`At least ${MIN_PASSWORD} characters`} value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)} required minLength={MIN_PASSWORD} />
                  </div>
                  <div className="input-group" style={{ position: 'relative' }}>
                    <label className="input-label" htmlFor="login-confirm">Confirm new password</label>
                    <input id="login-confirm" className="input" type={showPw ? 'text' : 'password'} autoComplete="new-password"
                      placeholder="Type it again" value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)} required style={{ paddingRight: 42 }} />
                    <button type="button" onClick={() => setShowPw(!showPw)} className="btn btn-ghost btn-icon login-eye"
                      aria-label={showPw ? 'Hide passwords' : 'Show passwords'}>
                      {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          <button className="btn btn-primary login-submit" type="submit"
            disabled={loading || sending || (mode !== 'password' && codeSent && code.length < 6)}>
            {(loading || sending) && <Loader2 size={16} className="spin" />}
            {submitLabel}
          </button>
        </form>

        {mode === 'password' && (
          <>
            <div className="login-divider"><span>or</span></div>
            <button type="button" className="btn btn-secondary login-alt" onClick={() => switchMode('code')}>
              <Mail size={16} /> Email me a sign-in code
            </button>
          </>
        )}
        {mode === 'code' && (
          <button type="button" className="btn btn-ghost login-alt" style={{ marginTop: 12 }} onClick={() => switchMode('password')}>
            <KeyRound size={16} /> Use my password instead
          </button>
        )}

        <p style={{ marginTop: 24, fontSize: 12, color: 'var(--color-text-3)' }}>
          Contact your admin if you need an account
        </p>
      </div>
    </div>
  )
}
