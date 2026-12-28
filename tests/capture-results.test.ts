import { describe, it, expect, beforeEach, vi } from 'vitest'
import { adminCookie, loadAuth, query, recentIso, sqlOf } from './function-harness'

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

beforeEach(async () => {
  vi.resetModules()
  query.mockReset()
  process.env.JWT_SECRET = 'test-secret-do-not-use-in-production'
  const auth = await loadAuth()
  cookie = adminCookie(auth)
})

const run = async () => {
  const handler = (await import('../netlify/functions/capture-results')).handler
  return handler({ httpMethod: 'GET', headers: { cookie }, body: null }, {})
}

describe('capture-results', () => {
  it('copies finished draw matches into match_results', async () => {
    query.mockImplementation(async (sql: unknown) => {
      const s = sqlOf(sql)
      if (s.includes('FROM api_tennis_circuit')) return { rows: [healthyCircuit], rowCount: 1 }
      if (s.includes('MAX(draw_synced_at)')) return { rows: [{ last_draw_sync: recentIso() }], rowCount: 1 }
      if (s.includes('MAX(captured_at)')) return { rows: [{ last_capture: recentIso() }], rowCount: 1 }
      if (s.includes('FROM tournaments')) return { rows: [{ count: 0 }], rowCount: 1 }
      if (s.includes('INSERT INTO match_results')) return { rows: [{ id: 1 }, { id: 2 }], rowCount: 2 }
      if (s.includes('SELECT COUNT(*) as total FROM match_results')) return { rows: [{ total: '12' }], rowCount: 1 }
      if (s.includes('DATE_TRUNC')) return { rows: [{ month: new Date('2026-03-01T00:00:00Z'), count: '12' }], rowCount: 1 }
      return { rows: [], rowCount: 0 }
    })

    const res = await run()
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(200)
    expect(body.success).toBe(true)
    expect(body.captured).toBe(2)
    expect(body.total).toBe(12)
    expect(body.byMonth[0].count).toBe(12)
  })

  it('circuit-breaks on a recorded billing error without writing results', async () => {
    query.mockImplementation(async (sql: unknown) => {
      const s = sqlOf(sql)
      if (s.includes('FROM api_tennis_circuit')) {
        return {
          rows: [{
            ...healthyCircuit,
            circuit_state: 'open',
            last_status: 'billing_error',
            last_error: 'Please make the payment for your account!',
          }],
          rowCount: 1,
        }
      }
      return { rows: [], rowCount: 0 }
    })

    const res = await run()
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(402)
    expect(body.success).toBe(false)
    expect(body.status).toBe('circuit_open')
    expect(query.mock.calls.some(([sql]) => sqlOf(sql).includes('INSERT INTO match_results'))).toBe(false)
  })

  it('returns 500 when capture queries fail', async () => {
    query.mockImplementation(async (sql: unknown) => {
      const s = sqlOf(sql)
      if (s.includes('FROM api_tennis_circuit')) return { rows: [healthyCircuit], rowCount: 1 }
      if (s.includes('MAX(draw_synced_at)')) return { rows: [{ last_draw_sync: recentIso() }], rowCount: 1 }
      if (s.includes('MAX(captured_at)')) return { rows: [{ last_capture: recentIso() }], rowCount: 1 }
      if (s.includes('FROM tournaments')) return { rows: [{ count: 0 }], rowCount: 1 }
      throw new Error('insert failed')
    })

    const res = await run()
    expect(res.statusCode).toBe(500)
    expect(JSON.parse(res.body).success).toBe(false)
  })
})
