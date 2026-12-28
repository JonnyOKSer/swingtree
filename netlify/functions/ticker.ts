import type { Handler, HandlerEvent, HandlerContext } from '@netlify/functions'
import { getPool } from './db'

/**
 * Ticker API - Returns today's match results for the ticker component
 *
 * GET /api/ticker
 * Optional query param: ?tournamentKey=123 to filter by tournament
 *
 * Returns matches from today that are either:
 * - Completed (have a winner)
 * - In progress (live)
 */

interface TickerMatch {
  matchKey: string
  tour: 'ATP' | 'WTA'
  round: string
  tournamentKey: string
  tournamentName: string
  tournamentShortName: string
  player1Name: string
  player2Name: string
  winnerName: string | null
  score: string
  isLive: boolean
  indicator: '✅' | '❌' | '⚡' | ''
  showTree: boolean  // First set score correct (shown separately)
  scheduledAt: string
  firstSet?: {
    predictedScore: string | null
    winnerWonFirstSet: boolean | null  // true if match winner won first set
  }
}

function shortenTournamentName(name: string): string {
  // Remove common suffixes
  return name
    .replace(/\s*Open$/i, '')
    .replace(/\s*Masters$/i, '')
    .replace(/\s*Championships?$/i, '')
    .replace(/\s*Classic$/i, '')
    .replace(/\s*International$/i, '')
    .replace(/\s*Grand Prix$/i, '')
    .trim()
    .substring(0, 20)
}

function formatScoreWinnerFirst(
  score: string,
  _player1Name: string,
  _player2Name: string,
  _winnerName: string | null
): string {
  if (!score) return ''

  // Parse set score like "0 - 2" or "1-2"
  const match = score.match(/(\d+)\s*-\s*(\d+)/)
  if (!match) return score

  const p1Sets = parseInt(match[1], 10)
  const p2Sets = parseInt(match[2], 10)

  // Always show higher number first (winner's sets)
  const winnerSets = Math.max(p1Sets, p2Sets)
  const loserSets = Math.min(p1Sets, p2Sets)
  return `${winnerSets}-${loserSets}`
}

function inferWinnerFromScore(
  score: string,
  player1Name: string,
  player2Name: string,
  winnerName: string | null,
  isLive: boolean
): string | null {
  if (winnerName) return winnerName
  if (isLive) return null
  if (!score) return null

  // Parse set score like "0 - 2" or "1-2"
  const match = score.match(/(\d+)\s*-\s*(\d+)/)
  if (!match) return null

  const p1Sets = parseInt(match[1], 10)
  const p2Sets = parseInt(match[2], 10)

  // In best of 3, winner needs 2 sets. In best of 5, winner needs 3.
  if (p1Sets >= 2 && p1Sets > p2Sets) return player1Name
  if (p2Sets >= 2 && p2Sets > p1Sets) return player2Name

  return null
}

function determineIndicators(
  prediction: { correct?: boolean; first_set_score_correct?: boolean; divergence?: boolean } | null
): { match: '✅' | '❌' | '⚡' | ''; tree: boolean } {
  if (!prediction) return { match: '', tree: false }

  // Tree shows when first set score is correct (independent of match result)
  const tree = prediction.first_set_score_correct === true

  // Match result indicator
  if (prediction.correct === true) return { match: '✅', tree }
  if (prediction.correct === false) return { match: '❌', tree }

  // Divergence shown only if match result not yet known
  if (prediction.divergence) return { match: '⚡', tree }

  return { match: '', tree }
}

const handler: Handler = async (event: HandlerEvent, _context: HandlerContext) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=60'
  }

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' }
  }

  try {
    const pool = getPool()
    const queryParams = event.queryStringParameters || {}
    const tournamentKeyFilter = queryParams.tournamentKey

    // Query for today's matches from draw_matches joined with predictions
    // Include both completed and live matches
    // Use DISTINCT ON to prevent duplicates when multiple predictions match
    const result = await pool.query(`
      SELECT DISTINCT ON (dm.match_key)
        dm.match_key,
        dm.tour,
        dm.round_normalized as round,
        dm.tournament_key::text as tournament_key,
        dm.tournament_name,
        dm.player_1_name,
        dm.player_2_name,
        dm.winner_name,
        dm.final_result as score,
        dm.status,
        dm.scheduled_date,
        dm.scheduled_time,
        pl.correct,
        pl.first_set_score_correct,
        pl.first_set_winner,
        pl.predicted_winner,
        pl.first_set_score
      FROM draw_matches dm
      LEFT JOIN prediction_log pl ON (
        -- Tournament name fuzzy match (either contains the other)
        (LOWER(dm.tournament_name) LIKE '%' || LOWER(SPLIT_PART(pl.tournament, ' ', 1)) || '%'
         OR LOWER(pl.tournament) LIKE '%' || LOWER(dm.tournament_name) || '%')
        AND dm.round_normalized = pl.round
        AND COALESCE(dm.tour, 'ATP') = COALESCE(pl.tour, 'ATP')
        -- Player last name matching (handles "S. Kenin" vs "Sofia Kenin")
        AND (
          (LOWER(dm.player_1_name) LIKE '%' || LOWER(REGEXP_REPLACE(pl.player_a, '^.* ', '')) || '%'
           AND LOWER(dm.player_2_name) LIKE '%' || LOWER(REGEXP_REPLACE(pl.player_b, '^.* ', '')) || '%')
          OR
          (LOWER(dm.player_1_name) LIKE '%' || LOWER(REGEXP_REPLACE(pl.player_b, '^.* ', '')) || '%'
           AND LOWER(dm.player_2_name) LIKE '%' || LOWER(REGEXP_REPLACE(pl.player_a, '^.* ', '')) || '%')
        )
      )
      WHERE dm.scheduled_date >= CURRENT_DATE - INTERVAL '1 day'
        AND dm.status IN ('finished', 'live')
        ${tournamentKeyFilter ? 'AND dm.tournament_key::text = $1' : ''}
      ORDER BY
        dm.match_key,
        pl.prediction_date DESC NULLS LAST
    `, tournamentKeyFilter ? [tournamentKeyFilter] : [])

    // Re-sort after DISTINCT ON (which requires ORDER BY match_key first)
    const sortedRows = result.rows.sort((a, b) => {
      // Live matches first
      if (a.status === 'live' && b.status !== 'live') return -1
      if (b.status === 'live' && a.status !== 'live') return 1
      // Then by date descending
      if (a.scheduled_date > b.scheduled_date) return -1
      if (a.scheduled_date < b.scheduled_date) return 1
      // Then by time descending
      if (a.scheduled_time && b.scheduled_time) {
        if (a.scheduled_time > b.scheduled_time) return -1
        if (a.scheduled_time < b.scheduled_time) return 1
      }
      return 0
    })

    const matches: TickerMatch[] = sortedRows.map(row => {
      const isLive = row.status === 'live'
      const winnerName = inferWinnerFromScore(row.score, row.player_1_name, row.player_2_name, row.winner_name, isLive)

      return {
      matchKey: row.match_key,
      tour: row.tour as 'ATP' | 'WTA',
      round: row.round || 'R32',
      tournamentKey: row.tournament_key,
      tournamentName: row.tournament_name,
      tournamentShortName: shortenTournamentName(row.tournament_name),
      player1Name: row.player_1_name,
      player2Name: row.player_2_name,
      winnerName,
      score: formatScoreWinnerFirst(row.score, row.player_1_name, row.player_2_name, winnerName),
      isLive,
      ...(() => {
        const indicators: { match: TickerMatch['indicator']; tree: boolean } = winnerName
          ? determineIndicators({
              correct: row.correct,
              first_set_score_correct: row.first_set_score_correct,
              divergence: Boolean(row.first_set_winner && row.predicted_winner && row.first_set_winner !== row.predicted_winner)
            })
          : { match: '', tree: false }
        return { indicator: indicators.match, showTree: indicators.tree }
      })(),
      scheduledAt: row.scheduled_date ?
        `${row.scheduled_date}T${row.scheduled_time || '00:00'}:00Z` :
        new Date().toISOString(),
      firstSet: row.first_set_score ? {
        predictedScore: row.first_set_score,
        winnerWonFirstSet: row.first_set_winner && winnerName
          ? row.first_set_winner.toLowerCase().includes(winnerName.split(' ').pop()?.toLowerCase() || '')
          : null
      } : undefined
    }})

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        matches,
        count: matches.length
      })
    }
  } catch (error) {
    console.error('[ticker] Error:', error)
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
        matches: []
      })
    }
  }
}

export { handler }
