import type { Handler, HandlerEvent, HandlerContext } from '@netlify/functions'
import { createLogoutCookie, getBaseUrl } from './auth-utils.js'

/**
 * Logout Endpoint
 *
 * Clears the session cookie and redirects to the entrance page.
 *
 * Endpoint: POST /api/auth-logout
 *
 * Response: 302 redirect to /
 */
export const handler: Handler = async (event: HandlerEvent, _context: HandlerContext) => {
  const jsonHeaders: Record<string, string> = { 'Content-Type': 'application/json' }

  // Allow both POST and GET for convenience
  if (event.httpMethod !== 'POST' && event.httpMethod !== 'GET') {
    return {
      statusCode: 405,
      headers: jsonHeaders,
      body: JSON.stringify({ error: 'Method not allowed' })
    }
  }

  const baseUrl = getBaseUrl()
  const logoutCookie = createLogoutCookie()
  const redirectHeaders: Record<string, string> = {
    Location: baseUrl + '/',
    'Set-Cookie': logoutCookie
  }

  return {
    statusCode: 302,
    headers: redirectHeaders,
    body: ''
  }
}
