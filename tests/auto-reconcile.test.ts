import { describe, it, expect, beforeEach, vi } from 'vitest'
import { adminCookie, jsonResponse, loadAuth, query, sqlOf } from './function-harness'

vi.mock('../netlify/functions/db.js', () => ({ getPool: () => ({ query }) }))
vi.mock('../netlify/functions/db', () => ({ getPool: () => ({ query }) }))

let cookie = ''
const updates: unknown[][] = []

const pending = (over: Record<string, unknown> = {}) => ({
  id: 1,
  player_a: 'Iga Swiatek',
  player_b: 'Aryna Sabalenka',
  predicted_winner: 'Iga Swiatek',
  first_set_winner: 'Iga Swiatek',
  first_set_score: '6-4',
  prediction_date: '2026-03-20',
  first_set_over_9_5_prob: 0.4,
  ...over,
})

beforeEach(async () => {
  vi.resetModules()
  query.mockReset()
  updates.length = 0
  process.env.JWT_SECRET = 'test-secret-do-not-use-in-production'
  const auth = await loadAuth()
  cookie = adminCookie(auth)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ events: [] })))
})

const mockResults = (opts: {
  results?: Record<string, unknown>[]
  draws?: Record<string, unknown>[]
  pendingRows?: Record<string, unknown>[]
}) => {
  query.mockImplementation(async (sql: unknown, params?: unknown[]) => {
    const s = sqlOf(sql)
    if (s.includes('FROM match_results')) return { rows: opts.results ?? [], rowCount: (opts.results ?? []).length }
    if (s.includes('FROM draw_matches')) return { rows: opts.draws ?? [], rowCount: (opts.draws ?? []).length }
    if (s.includes('FROM prediction_log')) return { rows: opts.pendingRows ?? [], rowCount: (opts.pendingRows ?? []).length }
    if (s.includes('UPDATE prediction_log')) {
      updates.push(params ?? [])
      return { rows: [], rowCount: 1 }
    }
    return { rows: [], rowCount: 0 }
  })
}

const run = async () => {
  const handler = (await import('../netlify/functions/auto-reconcile')).handler
  return handler({ httpMethod: 'GET', headers: { cookie }, body: null }, {})
}

describe('auto-reconcile name matching', () => {
  it('matches accent-folded names', async () => {
    mockResults({
      results: [{
        player_1_name: 'Iga Świątek',
        player_2_name: 'Aryna Sabalenka',
        winner_name: 'Iga Świątek',
        loser_name: 'Aryna Sabalenka',
        final_result: '6-4 6-3',
      }],
      pendingRows: [pending()],
    })

    const res = await run()
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(200)
    expect(body.stats.reconciled).toBe(1)
    expect(body.stats.correct).toBe(1)
    expect(updates).toHaveLength(1)
  })

  it('matches initials against full names', async () => {
    mockResults({
      results: [{
        player_1_name: 'Jannik Sinner',
        player_2_name: 'Carlos Alcaraz',
        winner_name: 'Jannik Sinner',
        loser_name: 'Carlos Alcaraz',
        final_result: '7-6 6-4',
      }],
      pendingRows: [pending({
        player_a: 'J. Sinner',
        player_b: 'C. Alcaraz',
        predicted_winner: 'J. Sinner',
        first_set_winner: 'J. Sinner',
      })],
    })

    const res = await run()
    expect(JSON.parse(res.body).stats.reconciled).toBe(1)
  })

  it('matches reversed player order', async () => {
    mockResults({
      results: [{
        player_1_name: 'Carlos Alcaraz',
        player_2_name: 'Jannik Sinner',
        winner_name: 'Jannik Sinner',
        loser_name: 'Carlos Alcaraz',
        final_result: '6-3 6-4',
      }],
      pendingRows: [pending({
        player_a: 'Jannik Sinner',
        player_b: 'Carlos Alcaraz',
        predicted_winner: 'Jannik Sinner',
      })],
    })

    const res = await run()
    expect(JSON.parse(res.body).stats.correct).toBe(1)
  })

  it('is idempotent when nothing is left unreconciled', async () => {
    mockResults({
      results: [{
        player_1_name: 'Jannik Sinner',
        player_2_name: 'Carlos Alcaraz',
        winner_name: 'Jannik Sinner',
        loser_name: 'Carlos Alcaraz',
        final_result: '6-3 6-4',
      }],
      pendingRows: [],
    })

    const res = await run()
    const body = JSON.parse(res.body)
    expect(body.stats.reconciled).toBe(0)
    expect(updates).toHaveLength(0)
    const pendingSql = query.mock.calls.find(([sql]) => sqlOf(sql).includes('FROM prediction_log'))
    expect(sqlOf(pendingSql?.[0])).toMatch(/reconciled_at IS NULL/)
    expect(sqlOf(pendingSql?.[0])).toMatch(/actual_winner IS NULL/)
  })
})
