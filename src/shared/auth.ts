import { supabase } from './supabase'

export type LicenseValidationResult = {
  valid: boolean
  reason?: 'NO_LICENSE' | 'EXPIRED' | 'REVOKED' | string
  status?: string
  expires_at?: string
}

export async function register(email: string, password: string) {
  const { data, error } = await supabase.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
  })

  if (error) throw error
  return data
}

export async function login(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  })

  if (error) throw error
  return data
}

export async function logout() {
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

export async function getCurrentSession() {
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  return data.session
}

export async function redeemInvite(code: string) {
  const normalizedCode = code.trim().toUpperCase()

  const { data, error } = await supabase.functions.invoke('redeem-invite', {
    body: { code: normalizedCode },
  })

  if (error) {
    let message = error.message

    if (error.context instanceof Response) {
      try {
        const responseBody = await error.context.clone().json()
        message = responseBody.error || message
      } catch {
        // Keep the original error message.
      }
    }

    throw new Error(message)
  }

  if (
    data &&
    typeof data === 'object' &&
    'success' in data &&
    data.success === false
  ) {
    throw new Error(
      'error' in data && typeof data.error === 'string'
        ? data.error
        : 'Invitation activation failed'
    )
  }

  return data
}

export async function validateLicense(): Promise<LicenseValidationResult> {
  const { data, error } = await supabase.functions.invoke('validate-license', {
    body: {},
  })

  if (error) throw error

  if (!data || typeof data !== 'object' || typeof data.valid !== 'boolean') {
    throw new Error('The licensing service returned an invalid response.')
  }

  return data as LicenseValidationResult
}

export type AdminInvitation = {
  id: string
  email: string
  status: string
  expires_at: string
  created_at: string
  code?: string
}

export async function getAdminDashboard(): Promise<{
  isAdmin: boolean
  invitations: AdminInvitation[]
}> {
  const { data, error } = await supabase.functions.invoke('admin-dashboard', {
    body: {},
  })

  if (error) throw error

  if (!data || typeof data !== 'object' || typeof data.isAdmin !== 'boolean') {
    throw new Error('The admin service returned an invalid response.')
  }

  return data as { isAdmin: boolean; invitations: AdminInvitation[] }
}

export async function createInvitation(
  email: string,
  expiresInDays: number
): Promise<AdminInvitation> {
  const { data, error } = await supabase.functions.invoke('create-invite', {
    body: { email: email.trim().toLowerCase(), expiresInDays },
  })

  if (error) throw error

  if (!data?.success || !data?.invitation?.code) {
    throw new Error(
      typeof data?.error === 'string'
        ? data.error
        : 'Invitation creation failed.'
    )
  }

  return data.invitation as AdminInvitation
}