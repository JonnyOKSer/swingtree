/**
 * Shared api-tennis.com health checks and circuit state.
 *
 * The 58-day draw outage happened because billing payloads (`error: "1"`,
 * "Please make the payment for your account!") and empty `result` arrays were
 * treated as ordinary zero-row syncs. This helper classifies those responses,
 * records consecutive failures, and exposes freshness so sync, capture, and
 * the watchdog fail closed instead of reporting a healthy empty run.
 */

import type { Pool } from 'pg'
import { readJson } from './http-json.js'
import type { ApiTennisResponse } from './api-tennis-types.js'
import {
  DRAW_SYNC_DEAD_HOURS,
  DRAW_SYNC_STALE_HOURS,
} from './watchdog-rules.js'

export const API_TENNIS_BASE = 'https://api.api-tennis.com/tennis/'

/** Consecutive expected-window empty syncs before the circuit opens. */
export const EMPTY_SYNC_CIRCUIT_THRESHOLD = 4

/** match_results is stale if nothing has been captured for this long during an active window. */
export const RESULTS_STALE_HOURS = 12

export type CircuitStatus =
  | 'ok'
  | 'billing_error'
  | 'auth_error'
  | 'rate_limited'
  | 'outage'
  | 'empty_sync'
  | 'circuit_open'
  | 'stale'

export type CircuitStateName = 'closed' | 'open'

export interface ApiTennisInspection<T> {
  ok: boolean
  status: CircuitStatus
  httpStatus: number
  message: string
  result: T | null
}

export interface CircuitState {
  consecutive_empty_syncs: number
  consecutive_failures: number
  circuit_state: CircuitStateName
  last_status: CircuitStatus | null
  last_error: string | null
  last_success_at: string | null
  last_failure_at: string | null
}

export interface FeedFreshness {
  last_draw_sync: string | null
  last_results_capture: string | null
  active_tournament_window: boolean
  hours_since_draw_sync: number
  hours_since_results_capture: number
}

export interface FreshnessVerdict {
  healthy: boolean
  status: CircuitStatus
  message: string
  details: FeedFreshness & { circuit: CircuitState }
}

export class ApiTennisCircuitError extends Error {
  readonly status: CircuitStatus
  readonly httpStatus: number

  constructor(status: CircuitStatus, message: string, httpStatus = 503) {
    super(message)
    this.name = 'ApiTennisCircuitError'
    this.status = status
    this.httpStatus = httpStatus
  }
}

const BILLING_TEXT =
  /please make the payment|payment for your account|billing|subscription.*(expir|unpaid|inactive)|account.*(suspend|unpaid)/i

const AUTH_TEXT = /invalid.*(api)?key|unauthori[sz]ed|forbidden|api key/i

function asText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function hoursSince(iso: string | null | undefined, now: number): number {
  if (!iso) return Infinity
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return Infinity
  return (now - then) / 3.6e6
}

function toIso(value: unknown): string | null {
  if (!value) return null
  if (value instanceof Date) return value.toISOString()
  const parsed = new Date(String(value))
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null
}

function classifyHttp(httpStatus: number): CircuitStatus | null {
  if (httpStatus === 402) return 'billing_error'
  if (httpStatus === 401 || httpStatus === 403) return 'auth_error'
  if (httpStatus === 429) return 'rate_limited'
  if (httpStatus >= 500 || httpStatus === 0) return 'outage'
  if (httpStatus < 200 || httpStatus >= 300) return 'outage'
  return null
}

function classifyPayloadText(text: string): CircuitStatus | null {
  if (!text) return null
  if (BILLING_TEXT.test(text)) return 'billing_error'
  if (AUTH_TEXT.test(text)) return 'auth_error'
  return null
}

/**
 * Classify an api-tennis HTTP response. Billing/auth/outage payloads and
 * missing `result` arrays are failures, not empty-but-healthy syncs.
 */
export function inspectApiTennisResponse<T>(opts: {
  httpStatus: number
  ok: boolean
  body: unknown
  expectResults?: boolean
}): ApiTennisInspection<T> {
  const { httpStatus, body, expectResults = false } = opts
  const httpKind = classifyHttp(httpStatus)
  const payloadText = asText(body)
  const payloadKind = classifyPayloadText(payloadText)

  if (payloadKind === 'billing_error' || httpKind === 'billing_error') {
    return {
      ok: false,
      status: 'billing_error',
      httpStatus,
      message: payloadText || `api-tennis.com billing error (HTTP ${httpStatus})`,
      result: null,
    }
  }

  if (httpKind === 'auth_error' || payloadKind === 'auth_error') {
    return {
      ok: false,
      status: 'auth_error',
      httpStatus,
      message: payloadText || `api-tennis.com auth error (HTTP ${httpStatus})`,
      result: null,
    }
  }

  if (httpKind === 'rate_limited') {
    return {
      ok: false,
      status: 'rate_limited',
      httpStatus,
      message: `api-tennis.com rate limited (HTTP ${httpStatus})`,
      result: null,
    }
  }

  if (httpKind === 'outage' || !opts.ok) {
    return {
      ok: false,
      status: 'outage',
      httpStatus,
      message: payloadText || `api-tennis.com outage (HTTP ${httpStatus})`,
      result: null,
    }
  }

  const record = body !== null && typeof body === 'object' && !Array.isArray(body)
    ? body as ApiTennisResponse<T>
    : null

  if (!record) {
    return {
      ok: false,
      status: 'outage',
      httpStatus,
      message: 'api-tennis.com returned a non-object payload',
      result: null,
    }
  }

  const errorFlag = record.error === '1' || record.error === 1
  if (errorFlag) {
    const nested = classifyPayloadText(asText(record.result)) || 'outage'
    return {
      ok: false,
      status: nested === 'auth_error' ? 'auth_error' : nested === 'billing_error' ? 'billing_error' : 'outage',
      httpStatus,
      message: asText(record.result) || 'api-tennis.com returned error=1',
      result: null,
    }
  }

  const result = (record.result ?? null) as T | null
  const emptyArray = Array.isArray(result) && result.length === 0
  const missingResult = result == null

  if ((emptyArray || missingResult) && expectResults) {
    return {
      ok: false,
      status: 'empty_sync',
      httpStatus,
      message: 'api-tennis.com returned no fixtures during an active tournament window',
      result: (Array.isArray(result) ? result : []) as T,
    }
  }

  return {
    ok: true,
    status: 'ok',
    httpStatus,
    message: 'ok',
    result: (result ?? ([] as unknown as T)),
  }
}

export function httpStatusForCircuit(status: CircuitStatus): number {
  if (status === 'billing_error') return 402
  if (status === 'auth_error') return 403
  if (status === 'rate_limited') return 429
  if (status === 'ok') return 200
  return 503
}

export async function fetchApiTennisJson<T>(url: string): Promise<ApiTennisInspection<T>> {
  let response: Response
  try {
    response = await fetch(url)
  } catch (error) {
    return {
      ok: false,
      status: 'outage',
      httpStatus: 0,
      message: error instanceof Error ? error.message : String(error),
      result: null,
    }
  }

  let body: unknown = null
  try {
    body = await readJson<unknown>(response)
  } catch {
    const text = await response.text().catch(() => '')
    body = text
  }

  return inspectApiTennisResponse<T>({
    httpStatus: response.status,
    ok: response.ok,
    body,
  })
}

export async function ensureCircuitTables(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS api_tennis_circuit (
      id INTEGER PRIMARY KEY DEFAULT 1,
      consecutive_empty_syncs INTEGER DEFAULT 0,
      consecutive_failures INTEGER DEFAULT 0,
      circuit_state VARCHAR(32) DEFAULT 'closed',
      last_status VARCHAR(32),
      last_error TEXT,
      last_success_at TIMESTAMP,
      last_failure_at TIMESTAMP,
      updated_at TIMESTAMP DEFAULT NOW(),
      CHECK (id = 1)
    )
  `)

  await pool.query(`
    CREATE TABLE IF NOT EXISTS draw_sync_log (
      id SERIAL PRIMARY KEY,
      synced_at TIMESTAMP DEFAULT NOW(),
      source VARCHAR(50),
      matches_synced INTEGER,
      tournaments_synced INTEGER,
      active_tournaments_expected INTEGER,
      errors TEXT[],
      success BOOLEAN
    )
  `)
}

const CLOSED_STATE: CircuitState = {
  consecutive_empty_syncs: 0,
  consecutive_failures: 0,
  circuit_state: 'closed',
  last_status: null,
  last_error: null,
  last_success_at: null,
  last_failure_at: null,
}

export async function readCircuitState(pool: Pool): Promise<CircuitState> {
  try {
    await ensureCircuitTables(pool)
    const result = await pool.query(`SELECT * FROM api_tennis_circuit WHERE id = 1`)
    if (result.rows.length === 0) {
      await pool.query(`
        INSERT INTO api_tennis_circuit (id, consecutive_empty_syncs, consecutive_failures, circuit_state)
        VALUES (1, 0, 0, 'closed')
        ON CONFLICT (id) DO NOTHING
      `)
      return { ...CLOSED_STATE }
    }
    const row = result.rows[0]
    return {
      consecutive_empty_syncs: Number(row.consecutive_empty_syncs) || 0,
      consecutive_failures: Number(row.consecutive_failures) || 0,
      circuit_state: row.circuit_state === 'open' ? 'open' : 'closed',
      last_status: (row.last_status as CircuitStatus) || null,
      last_error: row.last_error || null,
      last_success_at: toIso(row.last_success_at),
      last_failure_at: toIso(row.last_failure_at),
    }
  } catch (error) {
    console.error('[api-tennis-circuit] Failed to read circuit state:', error)
    return { ...CLOSED_STATE }
  }
}

export async function recordSyncOutcome(
  pool: Pool,
  outcome: {
    source: string
    status: CircuitStatus
    matchesSynced: number
    tournamentsSynced?: number | null
    activeTournamentsExpected?: number | null
    error?: string | null
  }
): Promise<CircuitState> {
  const previous = await readCircuitState(pool)
  const failed = outcome.status !== 'ok'
  const empty = outcome.status === 'empty_sync'
  const consecutiveEmpty = empty ? previous.consecutive_empty_syncs + 1 : (failed ? previous.consecutive_empty_syncs : 0)
  const consecutiveFailures = failed ? previous.consecutive_failures + 1 : 0

  const openImmediately =
    outcome.status === 'billing_error' ||
    outcome.status === 'auth_error' ||
    outcome.status === 'rate_limited'
  const openFromEmpties = consecutiveEmpty >= EMPTY_SYNC_CIRCUIT_THRESHOLD
  const circuitOpen = failed && (openImmediately || openFromEmpties || previous.circuit_state === 'open')
  const circuit_state: CircuitStateName = failed ? (circuitOpen ? 'open' : previous.circuit_state) : 'closed'

  const next: CircuitState = {
    consecutive_empty_syncs: failed && !empty ? previous.consecutive_empty_syncs : consecutiveEmpty,
    consecutive_failures: consecutiveFailures,
    circuit_state: failed ? circuit_state : 'closed',
    last_status: outcome.status,
    last_error: failed ? (outcome.error || outcome.status) : null,
    last_success_at: failed ? previous.last_success_at : new Date().toISOString(),
    last_failure_at: failed ? new Date().toISOString() : previous.last_failure_at,
  }

  try {
    await pool.query(
      `
        INSERT INTO api_tennis_circuit (
          id, consecutive_empty_syncs, consecutive_failures, circuit_state,
          last_status, last_error, last_success_at, last_failure_at, updated_at
        ) VALUES (1, $1, $2, $3, $4, $5, $6, $7, NOW())
        ON CONFLICT (id) DO UPDATE SET
          consecutive_empty_syncs = EXCLUDED.consecutive_empty_syncs,
          consecutive_failures = EXCLUDED.consecutive_failures,
          circuit_state = EXCLUDED.circuit_state,
          last_status = EXCLUDED.last_status,
          last_error = EXCLUDED.last_error,
          last_success_at = EXCLUDED.last_success_at,
          last_failure_at = EXCLUDED.last_failure_at,
          updated_at = NOW()
      `,
      [
        next.consecutive_empty_syncs,
        next.consecutive_failures,
        next.circuit_state,
        next.last_status,
        next.last_error,
        next.last_success_at,
        next.last_failure_at,
      ]
    )

    await pool.query(
      `
        INSERT INTO draw_sync_log (
          source, matches_synced, tournaments_synced, active_tournaments_expected, errors, success
        ) VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [
        outcome.source,
        outcome.matchesSynced,
        outcome.tournamentsSynced ?? null,
        outcome.activeTournamentsExpected ?? null,
        outcome.error ? [outcome.error] : null,
        !failed,
      ]
    )
  } catch (error) {
    console.error('[api-tennis-circuit] Failed to record sync outcome:', error)
  }

  return next
}

export async function tournamentWindowExpected(
  pool: Pool,
  dateStart: string,
  dateEnd: string
): Promise<boolean> {
  try {
    const tournaments = await pool.query(
      `
        SELECT COUNT(*)::int AS count
        FROM tournaments
        WHERE start_date IS NOT NULL
          AND end_date IS NOT NULL
          AND start_date <= $2::date
          AND end_date >= $1::date
      `,
      [dateStart, dateEnd]
    )
    if (Number(tournaments.rows[0]?.count) > 0) return true
  } catch {
    // tournaments table may not exist
  }

  try {
    const draws = await pool.query(
      `
        SELECT COUNT(*)::int AS count
        FROM draw_matches
        WHERE scheduled_date >= $1::date
          AND scheduled_date <= $2::date
      `,
      [dateStart, dateEnd]
    )
    if (Number(draws.rows[0]?.count) > 0) return true
  } catch {
    // draw_matches may not exist
  }

  try {
    const preds = await pool.query(
      `
        SELECT COUNT(*)::int AS count
        FROM prediction_log
        WHERE prediction_date >= CURRENT_DATE - INTERVAL '2 days'
          AND prediction_date <= CURRENT_DATE + INTERVAL '2 days'
      `
    )
    if (Number(preds.rows[0]?.count) > 0) return true
  } catch {
    // prediction_log may not exist
  }

  return false
}

export async function readFeedFreshness(pool: Pool, now: number = Date.now()): Promise<FeedFreshness> {
  let lastDraw: string | null = null
  let lastCapture: string | null = null

  try {
    const draw = await pool.query(`SELECT MAX(draw_synced_at) AS last_draw_sync FROM draw_matches`)
    lastDraw = toIso(draw.rows[0]?.last_draw_sync)
  } catch {
    lastDraw = null
  }

  try {
    const results = await pool.query(`SELECT MAX(captured_at) AS last_capture FROM match_results`)
    lastCapture = toIso(results.rows[0]?.last_capture)
  } catch {
    lastCapture = null
  }

  const today = new Date(now).toISOString().slice(0, 10)
  const active = await tournamentWindowExpected(pool, today, today)

  return {
    last_draw_sync: lastDraw,
    last_results_capture: lastCapture,
    active_tournament_window: active,
    hours_since_draw_sync: hoursSince(lastDraw, now),
    hours_since_results_capture: hoursSince(lastCapture, now),
  }
}

export function evaluateFeedFreshness(
  freshness: FeedFreshness,
  circuit: CircuitState,
  now: number = Date.now()
): FreshnessVerdict {
  void now
  const details = { ...freshness, circuit }

  if (circuit.last_status === 'billing_error') {
    return {
      healthy: false,
      status: circuit.circuit_state === 'open' ? 'circuit_open' : 'billing_error',
      message: circuit.last_error || 'api-tennis.com billing error — circuit open',
      details,
    }
  }

  if (circuit.circuit_state === 'open') {
    return {
      healthy: false,
      status: 'circuit_open',
      message: circuit.last_error || `api-tennis circuit open after ${circuit.consecutive_failures} failures`,
      details,
    }
  }

  if (circuit.consecutive_empty_syncs >= EMPTY_SYNC_CIRCUIT_THRESHOLD) {
    return {
      healthy: false,
      status: 'circuit_open',
      message: `${circuit.consecutive_empty_syncs} consecutive empty api-tennis syncs`,
      details,
    }
  }

  if (freshness.hours_since_draw_sync > DRAW_SYNC_DEAD_HOURS) {
    const age = freshness.hours_since_draw_sync === Infinity
      ? 'never'
      : `${Math.floor(freshness.hours_since_draw_sync / 24)}d`
    return {
      healthy: false,
      status: 'stale',
      message: `Draw sync DEAD: draw_matches last written ${age} ago. Check the api-tennis.com subscription.`,
      details,
    }
  }

  if (freshness.active_tournament_window && freshness.hours_since_draw_sync > DRAW_SYNC_STALE_HOURS) {
    return {
      healthy: false,
      status: 'stale',
      message: `Draw sync stale: ${freshness.hours_since_draw_sync.toFixed(1)}h since draw_matches updated`,
      details,
    }
  }

  if (freshness.active_tournament_window && freshness.hours_since_results_capture > RESULTS_STALE_HOURS) {
    return {
      healthy: false,
      status: 'stale',
      message: `Results capture stale: match_results last written ${
        freshness.hours_since_results_capture === Infinity
          ? 'never'
          : `${freshness.hours_since_results_capture.toFixed(1)}h`
      } ago`,
      details,
    }
  }

  return {
    healthy: true,
    status: 'ok',
    message: 'Draw feed fresh',
    details,
  }
}

export async function checkLocalFeedHealth(pool: Pool, now: number = Date.now()): Promise<FreshnessVerdict> {
  const [freshness, circuit] = await Promise.all([
    readFeedFreshness(pool, now),
    readCircuitState(pool),
  ])
  return evaluateFeedFreshness(freshness, circuit, now)
}
