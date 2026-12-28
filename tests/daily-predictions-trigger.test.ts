import { describe, it, expect, beforeEach, vi } from 'vitest'
import { adminCookie, jsonResponse, loadAuth } from './function-harness'

let cookie = ''

beforeEach(async () => {
  vi.resetModules()
  process.env.JWT_SECRET = 'test-secret-do-not-use-in-production'
  process.env.TENNIS_ORACLE_API_KEY = 'oracle-key'
  process.env.TENNIS_ORACLE_URL = 'https://oracle.test'
  process.env.DISCORD_ADMIN_WEBHOOK_URL = ''
  const auth = await loadAuth()
  cookie = adminCookie(auth)
})

const run = async (withCookie = true) => {
  const handler = (await import('../netlify/functions/daily-predictions-trigger-background.mts')).default
  return handler(new Request('https://swingtree.ai/.netlify/functions/daily-predictions-trigger-background', {
    headers: withCookie ? { cookie } : {},
  }))
}

describe('daily-predictions-trigger-background', () => {
  it('refuses a non-admin caller', async () => {
    const res = await run(false)
    expect(res.status).toBe(403)
  })

  it('returns success when Railway /trigger produces predictions', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/health')) return jsonResponse({ status: 'healthy' })
      if (String(url).includes('/trigger')) {
        return jsonResponse({ success: true, status: { predictions_today: 18 } })
      }
      return jsonResponse({})
    }))

    const res = await run()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.preds).toBe(18)
  })

  it('treats a 403 lock as success because another run is in flight', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/health')) return jsonResponse({ status: 'healthy' })
      return jsonResponse({ error: 'locked' }, 403)
    }))

    const res = await run()
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.note).toMatch(/locked/)
  })

  it('returns 500 when Railway /trigger fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/health')) return jsonResponse({ status: 'healthy' })
      return jsonResponse({ error: 'boom' }, 500)
    }))

    const res = await run()
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.success).toBe(false)
    expect(body.status).toBe(500)
  })

  it('returns 500 when the Railway API key is missing', async () => {
    process.env.TENNIS_ORACLE_API_KEY = ''
    vi.resetModules()
    const auth = await loadAuth()
    cookie = adminCookie(auth)
    const res = await run()
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/no api key/)
  })
})
