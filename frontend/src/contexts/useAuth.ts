// Auth context object and hook (the provider lives in AuthContext.tsx, so
// that file only exports components and fast refresh keeps working).
import { createContext, useContext } from 'react'
import type { User } from '@/lib/types'

export interface AuthContextType {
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

export const AuthContext = createContext<AuthContextType | null>(null)

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
