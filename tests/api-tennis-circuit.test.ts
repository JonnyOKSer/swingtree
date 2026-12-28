import { describe, it, expect } from 'vitest'
import {
  inspectApiTennisResponse,
  evaluateFeedFreshness,
  EMPTY_SYNC_CIRCUIT_THRESHOLD,
  type CircuitState,
  type FeedFreshness,
} from '../netlify/functions/api-tennis-circuit'

const closed: CircuitState = {
  consecutive_empty_syncs: 0,
  consecutive_failures: 0,
  circuit_state: 'closed',
  last_status: 'ok',
  last_error: null,
  last_success_at: new Date().toISOString(),
  last_failure_at: null,
}

const fresh = (over: Partial<FeedFreshness> = {}): FeedFreshness => ({
  last_draw_sync: new Date().toISOString(),
  last_results_capture: new Date().toISOString(),
  active_tournament_window: true,
  hours_since_draw_sync: 0.5,
  hours_since_results_capture: 0.5,
  ...over,
})

describe('inspectApiTennisResponse', () => {
  it('accepts a normal fixture payload', () => {
    const verdict = inspectApiTennisResponse({
      httpStatus: 200,
      ok: true,
      body: { result: [{ event_key: 1 }] },
    })
    expect(verdict.ok).toBe(true)
    expect(verdict.status).toBe('ok')
  })

  it('detects the payment-required billing payload', () => {
    const verdict = inspectApiTennisResponse({
      httpStatus: 200,
      ok: true,
      body: { error: '1', result: 'Please make the payment for your account!' },
    })
    expect(verdict.ok).toBe(false)
    expect(verdict.status).toBe('billing_error')
    expect(verdict.message).toMatch(/payment/i)
  })

  it('detects error:"1" even without a payment sentence', () => {
    const verdict = inspectApiTennisResponse({
      httpStatus: 200,
      ok: true,
      body: { error: '1', result: 'upstream exploded' },
    })
    expect(verdict.ok).toBe(false)
    expect(verdict.status).toBe('outage')
  })

  it.each([401, 402, 403, 429, 500])('fails closed on HTTP %s', (httpStatus) => {
    const verdict = inspectApiTennisResponse({
      httpStatus,
      ok: false,
      body: { message: 'nope' },
    })
    expect(verdict.ok).toBe(false)
  })

  it('maps 402 to billing_error and 429 to rate_limited', () => {
    expect(inspectApiTennisResponse({ httpStatus: 402, ok: false, body: {} }).status).toBe('billing_error')
    expect(inspectApiTennisResponse({ httpStatus: 429, ok: false, body: {} }).status).toBe('rate_limited')
    expect(inspectApiTennisResponse({ httpStatus: 401, ok: false, body: {} }).status).toBe('auth_error')
  })

  it('treats an empty result as a failure when a tournament window is expected', () => {
    const verdict = inspectApiTennisResponse({
      httpStatus: 200,
      ok: true,
      body: { result: [] },
      expectResults: true,
    })
    expect(verdict.ok).toBe(false)
    expect(verdict.status).toBe('empty_sync')
  })

  it('allows an empty result on a quiet calendar', () => {
    const verdict = inspectApiTennisResponse({
      httpStatus: 200,
      ok: true,
      body: { result: [] },
      expectResults: false,
    })
    expect(verdict.ok).toBe(true)
  })

  it('treats a missing result array as empty when fixtures are expected', () => {
    const verdict = inspectApiTennisResponse({
      httpStatus: 200,
      ok: true,
      body: {},
      expectResults: true,
    })
    expect(verdict.status).toBe('empty_sync')
  })
})

describe('evaluateFeedFreshness', () => {
  it('passes a fresh feed with a closed circuit', () => {
    expect(evaluateFeedFreshness(fresh(), closed).healthy).toBe(true)
  })

  it('opens on a recorded billing error', () => {
    const verdict = evaluateFeedFreshness(fresh(), {
      ...closed,
      circuit_state: 'open',
      last_status: 'billing_error',
      last_error: 'Please make the payment for your account!',
    })
    expect(verdict.healthy).toBe(false)
    expect(verdict.status).toBe('circuit_open')
  })

  it('trips after consecutive empty syncs', () => {
    const verdict = evaluateFeedFreshness(fresh(), {
      ...closed,
      consecutive_empty_syncs: EMPTY_SYNC_CIRCUIT_THRESHOLD,
      last_status: 'empty_sync',
    })
    expect(verdict.healthy).toBe(false)
    expect(verdict.status).toBe('circuit_open')
  })

  it('flags a dead draw_matches timestamp even off-season', () => {
    const verdict = evaluateFeedFreshness(fresh({
      active_tournament_window: false,
      hours_since_draw_sync: 24 * 57,
    }), closed)
    expect(verdict.healthy).toBe(false)
    expect(verdict.message).toMatch(/Draw sync DEAD/)
  })

  it('flags stale match_results during an active window', () => {
    const verdict = evaluateFeedFreshness(fresh({
      hours_since_results_capture: 20,
    }), closed)
    expect(verdict.healthy).toBe(false)
    expect(verdict.message).toMatch(/Results capture stale/)
  })
})
