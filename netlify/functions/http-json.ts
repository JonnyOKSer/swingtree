/**
 * Parse a fetch Response body as JSON with a caller-supplied shape.
 * `Response.json()` is typed as Promise<unknown> under the current DOM/Node libs.
 */
export async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T
}

/** Narrow unknown JSON to a string-keyed object, or an empty object. */
export function asRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}
