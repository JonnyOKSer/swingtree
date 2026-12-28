import { vi } from 'vitest'

export const query = vi.fn()

export const SECRET = 'test-secret-do-not-use-in-production'

export async function loadAuth() {
  process.env.JWT_SECRET = SECRET
  return import('../netlify/functions/auth-utils')
}

export function adminCookie(auth: Awaited<ReturnType<typeof loadAuth>>, isAdmin = true) {
  const token = auth.createSessionToken({
    userId: 42,
    email: 'admin@example.com',
    name: 'Admin',
    tier: 'tree_top',
    status: 'active',
    trialEnd: null,
    isAdmin,
  })
  return `ashe-session=${token}`
}

export function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }
}

export const recentIso = () => new Date().toISOString()

export function sqlOf(sql: unknown): string {
  return String(sql).replace(/\s+/g, ' ')
}
