---
name: verify
description: Verify swingtree locally after a change. Use when checking lint, types, tests, build, auth gating, public reads, OAuth, or Stripe flows.
---

# Verify swingtree

Run the standard checks, then exercise the flows the change can affect. Do not re-enable the paused Netlify scheduled functions while Railway Postgres, tennis-oracle, or api-tennis.com are offline.

Endpoint auth inventory: [`docs/SECURITY.md`](../../../docs/SECURITY.md). Product flows: [`docs/PRODUCT.md`](../../../docs/PRODUCT.md).

## Standard local commands

```bash
npm run lint
npm run typecheck:functions
npm test
npm run build
```

All four must exit 0. Node 20 matches `netlify.toml` (`NODE_VERSION`).

## Key end-to-end flows

1. **Google OAuth + session cookie**
   - `GET /api/auth-google` redirects to Google and sets the `oauth-state` cookie.
   - `GET /api/auth-callback` exchanges the code, writes/updates the user, and sets the HTTP-only `ashe-session` JWT cookie.
   - `GET /api/auth-session` returns the signed-in user from that cookie; missing/invalid cookies return 401.
   - `POST /api/auth-logout` clears `ashe-session`.

2. **Public read endpoints** (must stay reachable without admin auth)
   - `GET /api/ticker`
   - `GET /api/tournaments`
   - `GET /api/results`
   - `GET /api/subscription-limits`

3. **Admin auth gating on write/sync/debug endpoints**
   - Admin checks use `getAdminSession()` / `getAdminSessionFromRequest()` in `netlify/functions/auth-utils.ts` (JWT `ashe-session` cookie, `isAdmin` claim).
   - Anonymous and non-admin requests must return 403 and must not touch the database.
   - Confirm at least: `/api/cleanup-draw`, `/api/fix-rounds`, `/api/sync-draw`, `/api/fix-live-status`, `/api/capture-results`, `/api/reconcile-predictions`, `/api/auto-reconcile`, `/api/admin-*`.
   - `/api/store-prediction` accepts an admin session **or** `ORACLE_API_KEY` / `PREDICTION_API_KEY`.
   - User-scoped writes stay user-scoped: `/api/toggle-alerts`, `/api/stripe-checkout`, `/api/stripe-portal` require a signed-in session, not admin.

4. **Stripe checkout / portal / webhook**
   - Checkout and portal require a valid `ashe-session` cookie.
   - `POST /api/stripe-webhook` must reject a missing or invalid `stripe-signature` with 400 and must not update the database.
   - A valid signed webhook updates `subscription_tier` / `subscription_status` and is idempotent on replay.

## Critical edge cases and historical failure modes

- **Railway Postgres / tennis-oracle outage:** public reads and admin tools should fail closed with a 500/unhealthy status rather than inventing data. Watchdog and keep-warm exist to detect this; they stay paused until bring-up.
- **api-tennis.com billing errors:** fixture fetches can return `error: "1"` (or a billing payload such as `Please make the payment for your account!`). Sync/fix-rounds must surface `billing_error` / `circuit_open` and must not write partial corrupt draw rows or count the run as a healthy empty sync.
- **Duplicate rounds and player-name matching:** draws mix abbreviated names (`J. Sinner`) with full names, Chinese surname order, and duplicate `UNKNOWN` rounds. Reconciliation and live-status fixes match on last name; cleanup-draw deletes duplicate player-pair rows. Verify a known pair still maps to one match.
- **Scheduled functions stay disabled until bring-up:** `netlify.toml` schedules and the in-code `schedule` exports in `keep-warm.mts`, `watchdog-background.mts`, and `daily-predictions-trigger-background.mts` remain commented out. While paused, those handlers are ordinary HTTP endpoints and stay admin-gated. Re-enable only after Railway Postgres, tennis-oracle, and api-tennis.com are healthy, and re-check that Clockwork invocations still succeed.
