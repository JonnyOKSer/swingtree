import { describe, it, expect, beforeEach, vi } from 'vitest'
import { adminCookie, jsonResponse, loadAuth, query, recentIso, sqlOf } from './function-harness'

vi.mock('../netlify/functions/db.js', () => ({ getPool: () => ({ query }) }))
vi.mock('../netlify/functions/db', () => ({ getPool: () => ({ query }) }))

let cookie = ''

const healthyCircuit = {
  consecutive_empty_syncs: 0,
  consecutive_failures: 0,
  circuit_state: 'closed',
  last_status: 'ok',
  last_error: null,
  last_success_at: recentIso(),
  last_failure_at: null,
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3.6e6).toISOString()

beforeEach(async () => {
  vi.resetModules()
  query.mockReset()
  process.env.JWT_SECRET = 'test-secret-do-not-use-in-production'
  process.env.DISCORD_ADMIN_WEBHOOK_URL = ''
  const auth = await loadAuth()
  cookie = adminCookie(auth)
})

const mockHealthyDb = (over: {
  circuit?: Record<string, unknown>
  lastDraw?: string | null
  lastCapture?: string | null
  active?: number
} = {}) => {
  query.mockImplementation(async (sql: unknown) => {
    const s = sqlOf(sql)
    if (s.includes('FROM watchdog_state')) {
      return { rows: [{ consecutive_failures: 0, last_alert: null, last_recovery: null, last_check: null }], rowCount: 1 }
    }
    if (s.includes('FROM api_tennis_circuit')) {
      return { rows: [over.circuit ?? healthyCircuit], rowCount: 1 }
    }
    if (s.includes('MAX(draw_synced_at)')) {
      return { rows: [{ last_draw_sync: over.lastDraw === undefined ? recentIso() : over.lastDraw }], rowCount: 1 }
    }
    if (s.includes('MAX(captured_at)')) {
      return { rows: [{ last_capture: over.lastCapture === undefined ? recentIso() : over.lastCapture }], rowCount: 1 }
    }
    if (s.includes('FROM tournaments')) return { rows: [{ count: over.active ?? 1 }], rowCount: 1 }
    return { rows: [], rowCount: 0 }
  })
}

const railwayHealthy = () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const href = String(url)
    if (href.includes('/health')) return jsonResponse({ status: 'healthy' })
    if (href.includes('/cron/status')) {
      return jsonResponse({
        predictions_today: 12,
        unreconciled_3d: 1,
        last_successful_runs: { 'auto-reconcile': hoursAgo(1) },
        data_freshness: { last_reconcile: hoursAgo(1), last_draw_sync: hoursAgo(0.5) },
      })
    }
    if (href.includes('/status')) return jsonResponse({ predictions_today: 12 })
    return jsonResponse({})
  }))
}

const run = async () => {
  const handler = (await import('../netlify/functions/watchdog-background.mts')).handler
  return handler({ httpMethod: 'GET', headers: { cookie }, body: null }, {})
}

describe('watchdog-background', () => {
  it('reports healthy when Railway and the local draw feed are fresh', async () => {
    mockHealthyDb()
    railwayHealthy()
    const res = await run()
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(200)
    expect(body.overall_healthy).toBe(true)
    expect(body.checks.draw_feed.healthy).toBe(true)
  })

  it('alerts and skips recovery when the api-tennis billing circuit is open', async () => {
    mockHealthyDb({
      circuit: {
        ...healthyCircuit,
        circuit_state: 'open',
        last_status: 'billing_error',
        last_error: 'Please make the payment for your account!',
        consecutive_failures: 3,
      },
    })
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/health')) return jsonResponse({ status: 'healthy' })
      return jsonResponse({})
    })
    vi.stubGlobal('fetch', fetchMock)

    const res = await run()
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(503)
    expect(body.overall_healthy).toBe(false)
    expect(body.checks.draw_feed.status).toBe('circuit_open')
    expect(body.actions).toContain('sent_feed_alert')
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/trigger'))).toBe(false)
  })

  it('flags consecutive empty syncs as a circuit trip', async () => {
    mockHealthyDb({
      circuit: {
        ...healthyCircuit,
        consecutive_empty_syncs: 4,
        last_status: 'empty_sync',
        circuit_state: 'open',
      },
    })
    railwayHealthy()
    const res = await run()
    const body = JSON.parse(res.body)
    expect(body.overall_healthy).toBe(false)
    expect(body.checks.draw_feed.healthy).toBe(false)
    expect(body.checks.draw_feed.message).toMatch(/empty api-tennis syncs|circuit open/i)
  })

  it('flags a stale draw_matches timestamp even if Railway looks fine', async () => {
    mockHealthyDb({ lastDraw: hoursAgo(24 * 57), lastCapture: hoursAgo(2), active: 0 })
    railwayHealthy()
    const res = await run()
    const body = JSON.parse(res.body)
    expect(body.overall_healthy).toBe(false)
    expect(body.checks.draw_feed.message).toMatch(/Draw sync DEAD/)
  })
})
