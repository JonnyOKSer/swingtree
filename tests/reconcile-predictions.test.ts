import { describe, it, expect, beforeEach, vi } from 'vitest'
import { adminCookie, loadAuth, query, sqlOf } from './function-harness'

vi.mock('../netlify/functions/db.js', () => ({ getPool: () => ({ query }) }))
vi.mock('../netlify/functions/db', () => ({ getPool: () => ({ query }) }))

let cookie = ''

beforeEach(async () => {
  vi.resetModules()
  query.mockReset()
  process.env.JWT_SECRET = 'test-secret-do-not-use-in-production'
  const auth = await loadAuth()
  cookie = adminCookie(auth)
})

const run = async () => {
  const handler = (await import('../netlify/functions/reconcile-predictions')).handler
  return handler({ httpMethod: 'GET', headers: { cookie }, body: null }, {})
}

describe('reconcile-predictions', () => {
  it('resolves an orphan and marks a finished prediction correct', async () => {
    query.mockImplementation(async (sql: unknown) => {
      const s = sqlOf(sql)
      if (s.includes('FROM ashe_predictions ap') && s.includes('match_key IS NULL')) {
        return {
          rows: [{
            id: 9,
            tournament_key: 5,
            round_normalized: 'R32',
            player_1_key: 100,
            player_2_key: 200,
            orphan_logged_at: null,
            predicted_at: new Date().toISOString(),
          }],
          rowCount: 1,
        }
      }
      if (s.includes('SELECT match_key FROM draw_matches')) {
        return { rows: [{ match_key: '5_R32_100_200' }], rowCount: 1 }
      }
      if (s.includes('JOIN draw_matches')) {
        return {
          rows: [{
            id: 9,
            match_key: '5_R32_100_200',
            predicted_winner_key: 100,
            predicted_winner_name: 'J. Sinner',
            first_set_winner_key: 100,
            first_set_winner_name: 'J. Sinner',
            predicted_first_set_score: '6-4',
            actual_winner_key: 100,
            actual_winner_name: 'Jannik Sinner',
            player_1_name: 'Jannik Sinner',
            player_2_name: 'Carlos Alcaraz',
            final_result: '6-4 6-3',
          }],
          rowCount: 1,
        }
      }
      return { rows: [], rowCount: 1 }
    })

    const res = await run()
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(200)
    expect(body.success).toBe(true)
    expect(body.orphans_found).toBe(1)
    expect(body.orphans_resolved).toBe(1)
    expect(body.predictions_reconciled).toBe(1)

    const resultUpdate = query.mock.calls.find(([sql, params]) =>
      sqlOf(sql).includes('SET result = $1') && Array.isArray(params) && params[0] === 'correct'
    )
    expect(resultUpdate).toBeTruthy()
  })

  it('returns a 500 shape when the database fails', async () => {
    query.mockRejectedValue(new Error('db down'))
    const res = await run()
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(500)
    expect(body.success).toBe(false)
    expect(body.errors[0]).toMatch(/db down/)
  })
})
