import { describe, it, expect, beforeEach, vi } from 'vitest'

const query = vi.fn()
vi.mock('../netlify/functions/db.js', () => ({ getPool: () => ({ query }) }))
vi.mock('../netlify/functions/db', () => ({ getPool: () => ({ query }) }))

const SECRET = 'test-secret-do-not-use-in-production'

/**
 * Write, sync, reconcile, and debug endpoints that used to answer anybody.
 * Admin session checks now use getAdminSession() from auth-utils.
 */
const HANDLER_ENDPOINTS = [
  'cleanup-draw',
  'fix-rounds',
  'sync-draw-simple',
  'fix-live-status',
  'sync-draw',
  'capture-results',
  'reconcile-predictions',
  'auto-reconcile',
  'api-tennis-test',
  'round-debug',
  'keep-warm',
  'watchdog-background',
] as const

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let auth: any

beforeEach(async () => {
  vi.resetModules()
  query.mockReset()
  query.mockResolvedValue({ rows: [], rowCount: 0 })
  process.env.JWT_SECRET = SECRET
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({}),
    text: async () => '',
  }))
  auth = await import('../netlify/functions/auth-utils')
})

const token = (isAdmin: boolean) =>
  auth.createSessionToken({
    userId: 42,
    email: 'player@example.com',
    name: 'Test Player',
    tier: 'baseline',
    status: 'active',
    trialEnd: null,
    isAdmin,
  })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = async (name: string): Promise<any> =>
  (await import(`../netlify/functions/${name}`)).handler

const req = (cookie?: string) => ({
  httpMethod: 'GET',
  headers: cookie ? { cookie } : {},
  body: null,
})

describe.each(HANDLER_ENDPOINTS)('%s authorisation', (name) => {
  it('refuses an anonymous request', async () => {
    const handler = await load(name)
    expect((await handler(req(), {})).statusCode).toBe(403)
  })

  it('refuses a signed-in non-admin', async () => {
    const handler = await load(name)
    const res = await handler(req(`ashe-session=${token(false)}`), {})
    expect(res.statusCode).toBe(403)
    expect(JSON.parse(res.body).error).toMatch(/admin/i)
  })

  it('refuses a forged token', async () => {
    const handler = await load(name)
    expect((await handler(req('ashe-session=forged'), {})).statusCode).toBe(403)
  })

  it('touches no data when authorisation fails', async () => {
    const handler = await load(name)
    await handler(req(), {})
    await handler(req(`ashe-session=${token(false)}`), {})
    expect(query).not.toHaveBeenCalled()
  })

  it('lets a real admin past the authorisation gate', async () => {
    const handler = await load(name)
    const res = await handler(req(`ashe-session=${token(true)}`), {})
    expect(res.statusCode).not.toBe(403)
  })
})

describe('auto-reconcile.mts authorisation', () => {
  const loadMts = async () =>
    (await import('../netlify/functions/auto-reconcile.mts')).handler

  it('refuses an anonymous request', async () => {
    const handler = await loadMts()
    expect((await handler(req(), {})).statusCode).toBe(403)
  })

  it('refuses a signed-in non-admin', async () => {
    const handler = await loadMts()
    const res = await handler(req(`ashe-session=${token(false)}`), {})
    expect(res.statusCode).toBe(403)
  })

  it('lets a real admin past the authorisation gate', async () => {
    const handler = await loadMts()
    const res = await handler(req(`ashe-session=${token(true)}`), {})
    expect(res.statusCode).not.toBe(403)
  })
})

describe('daily-predictions-trigger-background authorisation', () => {
  const loadTrigger = async () =>
    (await import('../netlify/functions/daily-predictions-trigger-background.mts')).default

  const request = (cookie?: string) =>
    new Request('https://swingtree.ai/.netlify/functions/daily-predictions-trigger-background', {
      headers: cookie ? { cookie } : {},
    })

  it('refuses an anonymous request', async () => {
    const handler = await loadTrigger()
    expect((await handler(request())).status).toBe(403)
  })

  it('refuses a signed-in non-admin', async () => {
    const handler = await loadTrigger()
    const res = await handler(request(`ashe-session=${token(false)}`))
    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/admin/i)
  })

  it('lets a real admin past the authorisation gate', async () => {
    const handler = await loadTrigger()
    const res = await handler(request(`ashe-session=${token(true)}`))
    expect(res.status).not.toBe(403)
  })
})
