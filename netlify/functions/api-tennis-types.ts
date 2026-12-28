/** Slice of api-tennis.com JSON used by sync/debug functions. */

export interface ApiTennisResponse<T = unknown> {
  error?: string | number
  result?: T
}
