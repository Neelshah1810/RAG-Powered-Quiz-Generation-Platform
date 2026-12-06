// ============================================================
// Academix AI — Auth Context
// Manages authentication state via Supabase Auth
// ============================================================
import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import api, { clearApiCache } from '@/lib/api'
import type { AxiosError } from 'axios'
import type { User } from '@/lib/types'

interface AuthContextType {
  user: User | null
  isLoading: boolean
  signIn: (email: string, password: string) => Promise<void>
  signInWithCode: (email: string, code: string) => Promise<void>
  resetPasswordWithCode: (email: string, code: string, newPassword: string) => Promise<void>
  signOut: () => Promise<void>
  /** Re-read /auth/me (after editing your profile). */
  refreshProfile: () => Promise<User | null>
  /**
   * True when a Supabase session exists but the profile could not be loaded
   * because the server was unreachable/erroring (not because access was denied).
   */
  profileUnavailable: boolean
}

const AuthContext = createContext<AuthContextType | null>(null)

const ROLES: ReadonlyArray<User['role']> = ['admin', 'teacher', 'student']

/** Accept only a real profile object — never an HTML page or an empty body. */
function toUser(data: unknown): User | null {
  if (!data || typeof data !== 'object') return null
  const p = data as Partial<User>
  if (!p.id || !p.role || !ROLES.includes(p.role)) return null
  const email = p.email || ''
  return {
    ...p,
    id: p.id,
    role: p.role,
    email,
    full_name: (p.full_name || '').trim() || email.split('@')[0] || 'User',
  } as User
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [profileUnavailable, setProfileUnavailable] = useState(false)

  // Fetch user profile from backend
  const fetchProfile = async (): Promise<User | null> => {
    try {
      const { data } = await api.get('/auth/me')
      const profile = toUser(data)
      if (!profile) console.error('[auth] /auth/me returned an invalid profile:', data)
      setUser(profile)
      setProfileUnavailable(false)
      return profile
    } catch (err) {
      const status = (err as AxiosError)?.response?.status
      if (status === 401 || status === 403 || status === 404) {
        // Genuinely not allowed in: no session, or no profile on this platform.
        setUser(null)
        setProfileUnavailable(false)
        return null
      }
      // Network blip / server error: don't log the user out. Keep whatever we
      // had; if we had nothing, AppShell offers a retry instead of the login page.
      setProfileUnavailable(true)
      return null
    }
  }

  useEffect(() => {
    // Check existing session on mount
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        fetchProfile().finally(() => setIsLoading(false))
      } else {
        setIsLoading(false)
      }
    })

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') clearApiCache()
        if (event === 'SIGNED_IN' && session) {
          // Supabase holds an auth lock while this callback runs; calling back
          // into supabase.auth (the API client reads the session) inside it can
          // deadlock, so defer the profile fetch until the callback returns.
          setTimeout(() => { void fetchProfile() }, 0)
        } else if (event === 'SIGNED_OUT') {
          setUser(null)
          setProfileUnavailable(false)
        }
      }
    )

    return () => subscription.unsubscribe()
  }, [])

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
    const profile = await fetchProfile()
    if (!profile) {
      await supabase.auth.signOut()
      throw new Error('Signed in, but your profile could not be loaded. Please try again or contact an administrator.')
    }
  }

  // Email-code sign-in: the backend emails a Supabase one-time code; verifying
  // it here returns a normal session.
  const signInWithCode = async (email: string, code: string) => {
    const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'email' })
    if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'That code is wrong or has expired. Check it or request a new one.' : error.message)
    const profile = await fetchProfile()
    if (!profile) {
      await supabase.auth.signOut()
      throw new Error('Signed in, but your profile could not be loaded. Please try again or contact an administrator.')
    }
  }

  // Password reset: the recovery code signs the user in, then the new password is saved.
  const resetPasswordWithCode = async (email: string, code: string, newPassword: string) => {
    const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.trim(), type: 'recovery' })
    if (error) throw new Error(/expired|invalid/i.test(error.message) ? 'That code is wrong or has expired. Check it or request a new one.' : error.message)
    const { error: updateError } = await supabase.auth.updateUser({ password: newPassword })
    if (updateError) {
      await supabase.auth.signOut()
      throw new Error(/different from the old/i.test(updateError.message) ? 'Choose a password different from your current one.' : updateError.message)
    }
    const profile = await fetchProfile()
    if (!profile) {
      await supabase.auth.signOut()
      throw new Error('Password changed, but your profile could not be loaded. Sign in again.')
    }
  }

  const signOut = async () => {
    clearApiCache()
    await supabase.auth.signOut()
    setUser(null)
    setProfileUnavailable(false)
  }

  return (
    <AuthContext.Provider value={{ user, isLoading, signIn, signInWithCode, resetPasswordWithCode, signOut, refreshProfile: fetchProfile, profileUnavailable }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
