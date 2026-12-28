import { describe, it, expect, beforeEach, vi } from 'vitest'
import { adminCookie, jsonResponse, loadAuth, query, sqlOf } from './function-harness'

vi.mock('../netlify/functions/db.js', () => ({ getPool: () => ({ query }) }))
vi.mock('../netlify/functions/db', () => ({ getPool: () => ({ query }) }))

const fixture = (over: Record<string, unknown> = {}) => ({
  event_key: 11,
  event_date: '2026-03-20',
  event_time: '12:00',
  event_first_player: 'Jannik Sinner',
  first_player_key: 100,
  event_second_player: 'Carlos Alcaraz',
  second_player_key: 200,
  event_final_result: null,
  event_winner: null,
  event_status: 'Not Started',
  event_type_type: 'Atp Singles',
  tournament_name: 'Miami',
  tournament_key: 5,
  tournament_round: 'ATP Miami - 1/32-finals',
  ...over,
})

let cookie = ''

beforeEach(async () => {
  vi.resetModules()
  query.mockReset()
  process.env.JWT_SECRET = 'test-secret-do-not-use-in-production'
  process.env.ATP_TENNIS_KEY = 'test-tennis-key'
  const auth = await loadAuth()
  cookie = adminCookie(auth)
  query.mockImplementation(async (sql: unknown) => {
    const s = sqlOf(sql)
    if (s.includes('FROM api_tennis_circuit')) return { rows: [], rowCount: 0 }
    if (s.includes('FROM tournaments')) return { rows: [{ count: 0 }], rowCount: 1 }
    if (s.includes('FROM draw_matches') && s.includes('COUNT')) return { rows: [{ count: 0 }], rowCount: 1 }
    if (s.includes('FROM prediction_log')) return { rows: [{ count: 0 }], rowCount: 1 }
    if (s.includes('SELECT tour FROM draw_matches')) return { rows: [], rowCount: 0 }
    if (s.includes('INSERT INTO draw_matches')) return { rows: [], rowCount: 1 }
    if (s.includes('UPDATE ashe_predictions')) return { rows: [], rowCount: 0 }
    return { rows: [], rowCount: 0 }
  })
})

const load = async () => (await import('../netlify/functions/sync-draw')).handler

const post = (body: unknown) => ({
  httpMethod: 'POST',
  headers: { cookie },
  body: JSON.stringify(body),
})

describe('sync-draw', () => {
  it('upserts fixtures and treats duplicate normalised rounds as one match key', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      result: [
        fixture({ tournament_round: 'ATP Miami - 1/32-finals' }),
        fixture({ event_key: 12, tournament_round: 'Round of 32' }),
      ],
    })))

    const handler = await load()
    const res = await handler(post({ date_start: '2026-03-20', date_end: '2026-03-21' }), {})
    const body = JSON.parse(res.body)

    expect(res.statusCode).toBe(200)
    expect(body.success).toBe(true)
    expect(body.matches_synced).toBe(2)

    const inserts = query.mock.calls.filter(([sql]) => sqlOf(sql).includes('INSERT INTO draw_matches'))
    expect(inserts).toHaveLength(2)
    expect(inserts[0][1][0]).toBe(inserts[1][1][0])
    expect(inserts[0][1][0]).toBe('5_R32_100_200')
  })

  it('fails fast on a billing payload and does not write draw rows', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      error: '1',
      result: 'Please make the payment for your account!',
    })))

    const handler = await load()
    const res = await handler(post({ date_start: '2026-03-20', date_end: '2026-03-21' }), {})
    const body = JSON.parse(res.body)

    expect(res.statusCode).toBe(402)
    expect(body.success).toBe(false)
    expect(body.status).toBe('billing_error')
    expect(query.mock.calls.some(([sql]) => sqlOf(sql).includes('INSERT INTO draw_matches'))).toBe(false)
  })

  it('does not treat an empty result as healthy when a tournament window is active', async () => {
    query.mockImplementation(async (sql: unknown) => {
      const s = sqlOf(sql)
      if (s.includes('FROM tournaments')) return { rows: [{ count: 1 }], rowCount: 1 }
      if (s.includes('FROM api_tennis_circuit')) return { rows: [], rowCount: 0 }
      return { rows: [], rowCount: 0 }
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ result: [] })))

    const handler = await load()
    const res = await handler(post({ date_start: '2026-03-20', date_end: '2026-03-27' }), {})
    const body = JSON.parse(res.body)

    expect(res.statusCode).toBe(503)
    expect(body.success).toBe(false)
    expect(body.status).toBe('empty_sync')
  })

  it('allows an empty sync when no tournament window is expected', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ result: [] })))

    const handler = await load()
    const res = await handler(post({ date_start: '2026-12-20', date_end: '2026-12-21' }), {})
    const body = JSON.parse(res.body)

    expect(res.statusCode).toBe(200)
    expect(body.success).toBe(true)
    expect(body.matches_synced).toBe(0)
  })

  it('refuses to call api-tennis while a billing circuit is open', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    query.mockImplementation(async (sql: unknown) => {
      const s = sqlOf(sql)
      if (s.includes('FROM api_tennis_circuit')) {
        return {
          rows: [{
            consecutive_empty_syncs: 0,
            consecutive_failures: 2,
            circuit_state: 'open',
            last_status: 'billing_error',
            last_error: 'Please make the payment for your account!',
            last_success_at: null,
            last_failure_at: new Date(),
          }],
          rowCount: 1,
        }
      }
      return { rows: [], rowCount: 0 }
    })

    const handler = await load()
    const res = await handler(post({ date_start: '2026-03-20', date_end: '2026-03-21' }), {})
    const body = JSON.parse(res.body)

    expect(res.statusCode).toBe(402)
    expect(body.status).toBe('circuit_open')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
