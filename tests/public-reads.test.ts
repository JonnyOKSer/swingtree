import { describe, it, expect, beforeEach, vi } from 'vitest'
import { query, sqlOf } from './function-harness'

vi.mock('../netlify/functions/db.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../netlify/functions/db.js')>()
  return { ...actual, getPool: () => ({ query }) }
})
vi.mock('../netlify/functions/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../netlify/functions/db')>()
  return { ...actual, getPool: () => ({ query }) }
})

beforeEach(() => {
  vi.resetModules()
  query.mockReset()
})

describe('results', () => {
  const load = async () => (await import('../netlify/functions/results')).handler

  it('returns the public track-record shape for empty data', async () => {
    query.mockResolvedValue({ rows: [], rowCount: 0 })
    const handler = await load()
    const res = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null }, {})
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(200)
    expect(body.success).toBe(true)
    expect(body.results.atp.match).toEqual({ wins: 0, total: 0, percentage: 0 })
    expect(body.results.combined.match.total).toBe(0)
    expect(body.results.byTournament).toEqual([])
  })

  it('aggregates tour rows into the public shape', async () => {
    query.mockImplementation(async (sql: unknown) => {
      const s = sqlOf(sql)
      if (s.includes('GROUP BY COALESCE(tour')) {
        return {
          rows: [{ tour: 'ATP', total: '10', match_wins: '7', first_set_total: '10', first_set_wins: '4' }],
          rowCount: 1,
        }
      }
      if (s.includes('GROUP BY confidence_tier')) {
        return { rows: [{ confidence_tier: 'STRONG', total: '4', wins: '3' }], rowCount: 1 }
      }
      if (s.includes('GROUP BY tournament')) {
        return {
          rows: [{
            tournament: 'Miami',
            tour: 'ATP',
            year: 2026,
            match_total: '10',
            match_wins: '7',
            first_set_total: '10',
            first_set_wins: '4',
          }],
          rowCount: 1,
        }
      }
      return { rows: [], rowCount: 0 }
    })

    const handler = await load()
    const res = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null }, {})
    const body = JSON.parse(res.body)
    expect(body.results.atp.match).toEqual({ wins: 7, total: 10, percentage: 70 })
    expect(body.results.byTier.STRONG.percentage).toBe(75)
    expect(body.results.byTournament[0].tournament).toBe('Miami')
  })

  it('returns 500 when the database fails', async () => {
    query.mockRejectedValue(new Error('db down'))
    const handler = await load()
    const res = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null }, {})
    expect(res.statusCode).toBe(500)
    expect(JSON.parse(res.body).success).toBe(false)
  })
})

describe('ticker', () => {
  const load = async () => (await import('../netlify/functions/ticker')).handler

  it('returns an empty public payload when nothing is live or finished', async () => {
    query.mockResolvedValue({ rows: [], rowCount: 0 })
    const handler = await load()
    const res = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null }, {})
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(200)
    expect(body).toMatchObject({ success: true, matches: [], count: 0 })
  })

  it('maps a finished match into the ticker shape', async () => {
    query.mockResolvedValue({
      rows: [{
        match_key: '5_R32_100_200',
        tour: 'ATP',
        round: 'R32',
        tournament_key: '5',
        tournament_name: 'Miami Open',
        player_1_name: 'Jannik Sinner',
        player_2_name: 'Carlos Alcaraz',
        winner_name: 'Jannik Sinner',
        score: '2-0',
        status: 'finished',
        scheduled_date: '2026-03-20',
        scheduled_time: '15:00',
        correct: true,
        first_set_score_correct: true,
        first_set_winner: 'Jannik Sinner',
        predicted_winner: 'Jannik Sinner',
        first_set_score: '6-4',
      }],
      rowCount: 1,
    })

    const handler = await load()
    const res = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null }, {})
    const body = JSON.parse(res.body)
    expect(body.count).toBe(1)
    expect(body.matches[0].matchKey).toBe('5_R32_100_200')
    expect(body.matches[0].indicator).toBe('✅')
    expect(body.matches[0].showTree).toBe(true)
    expect(body.matches[0].isLive).toBe(false)
  })

  it('returns 500 with an empty matches array on database failure', async () => {
    query.mockRejectedValue(new Error('db down'))
    const handler = await load()
    const res = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null }, {})
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(500)
    expect(body.success).toBe(false)
    expect(body.matches).toEqual([])
  })
})

describe('tournaments', () => {
  const load = async () => (await import('../netlify/functions/tournaments')).handler

  it('returns an empty list when nothing is active or upcoming', async () => {
    query.mockResolvedValue({ rows: [], rowCount: 0 })
    const handler = await load()
    const res = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null }, {})
    const body = JSON.parse(res.body)
    expect(res.statusCode).toBe(200)
    expect(body.success).toBe(true)
    expect(body.tournaments).toEqual([])
  })

  it('marks a tournament with recent predictions as active', async () => {
    query.mockImplementation(async (sql: unknown) => {
      const s = sqlOf(sql)
      if (s.includes('FROM prediction_log')) {
        return {
          rows: [{
            tournament: 'Miami Open',
            tour: 'ATP',
            pred_count: 8,
            completed_count: 2,
            last_pred_date: new Date().toISOString(),
            today_pending: 3,
            latest_round: 'R32',
            latest_completed: false,
          }],
          rowCount: 1,
        }
      }
      return { rows: [], rowCount: 0 }
    })

    const handler = await load()
    const res = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null }, {})
    const body = JSON.parse(res.body)
    expect(body.tournaments).toHaveLength(1)
    expect(body.tournaments[0].status).toBe('active')
    expect(body.tournaments[0].name).toBe('Miami Open')
    expect(body.tournaments[0].round).toBe('Round of 32')
  })

  it('returns 500 when the database fails', async () => {
    query.mockRejectedValue(new Error('db down'))
    const handler = await load()
    const res = await handler({ httpMethod: 'GET', headers: {}, queryStringParameters: {}, body: null }, {})
    expect(res.statusCode).toBe(500)
    expect(JSON.parse(res.body).success).toBe(false)
  })
})
