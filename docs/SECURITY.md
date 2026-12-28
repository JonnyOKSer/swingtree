# Security surface

Inventory of `netlify/functions/` after Phase 1 write-endpoint gating and Phase 2 pruning (debug/duplicate handlers removed). Session cookie name is `ashe-session` (HTTP-only JWT signed with `JWT_SECRET`).

Admin checks use `getAdminSession()` or `getAdminSessionFromRequest()` in `auth-utils.ts`. A missing, forged, or non-admin session returns **403** and must not touch the database.

## Public read endpoints

No session required.

| Endpoint | File |
|----------|------|
| `GET /api/ticker` | `ticker.ts` |
| `GET /api/tournaments` | `tournaments.ts` |
| `GET /api/results` | `results.ts` |
| `GET /api/subscription-limits` | `subscription-limits.ts` |

## OAuth, session, and access codes

| Endpoint | File | Notes |
|----------|------|--------|
| `GET /api/auth-google` | `auth-google.ts` | Starts Google OAuth; sets `oauth-state` |
| `GET /api/auth-callback` | `auth-callback.ts` | Exchanges the code, upserts the user, sets `ashe-session` |
| `POST /api/auth-code` | `auth-code.ts` | Validates an access code; invalid/expired → 401 |
| `GET /api/auth-session` | `auth-session.ts` | Missing/invalid cookie → 401 |
| `/api/auth-logout` | `auth-logout.ts` | Clears `ashe-session` |

## Signed-in user endpoints

Require a valid `ashe-session`. These are not admin-only.

| Endpoint | File | Extra rules |
|----------|------|-------------|
| `GET /api/draw/:slug` | `draw.ts` | 401 without session; 403 if the tier cannot open that tournament |
| `GET /api/drawsheet` | `drawsheet.ts` | 401 without session |
| `GET /api/pedigree-stats` | `pedigree-stats.ts` | 401 without session |
| `POST /api/toggle-alerts` | `toggle-alerts.ts` | Updates the signed-in user's alert flag |
| `POST /api/stripe-checkout` | `stripe-checkout.ts` | 401 without session; 403 for cap or `comp` |
| `POST /api/stripe-portal` | `stripe-portal.ts` | 401 without session |

## Admin-gated endpoints

Anonymous and non-admin callers receive 403.

**Admin UI / account tools**

- `admin-users.ts`, `admin-set-tier.ts`, `admin-extend-trial.ts`, `admin-generate-code.ts`
- `admin-draw-sync.ts`, `admin-reconcile.ts`, `admin-trigger-predictions.ts`
- `accuracy-stats.ts`, `model-comparison.ts`, `wagering-strategies.ts`

**Draw / results / ops handlers** (HTTP-invokable while schedules are paused)

- `cleanup-draw.ts`, `fix-rounds.ts`, `sync-draw.ts`, `fix-live-status.ts`
- `capture-results.ts`, `reconcile-predictions.ts`, `auto-reconcile.ts`
- `keep-warm.mts`, `watchdog-background.mts` (`getAdminSession`)
- `daily-predictions-trigger-background.mts` (`getAdminSessionFromRequest`)

## API key or admin

`POST /api/store-prediction` (`store-prediction.ts`) accepts an admin session **or** `x-api-key` / `Authorization: Bearer` matching `ORACLE_API_KEY` or `PREDICTION_API_KEY`. Otherwise 403.

## Webhook signature verification

`POST /api/stripe-webhook` (`stripe-webhook.ts`) requires a valid `stripe-signature` checked with `STRIPE_WEBHOOK_SECRET`. Missing or invalid signatures return 400 and do not update the database. Replay of `checkout.session.completed` is idempotent when the subscription is already recorded as active.

## Helpers (not HTTP APIs)

`auth-utils.ts`, `db.ts`, `draw-utils.ts`, `tournament-utils.ts`, `http-json.ts`, `api-tennis-circuit.ts`, `api-tennis-types.ts`, `espn-types.ts`, `watchdog-rules.ts`.

## Secrets and environment variables

Read from the environment; never commit values.

| Variable | Used for |
|----------|----------|
| `DATABASE_URL` | Postgres pool (`db.ts`) |
| `JWT_SECRET` | Session JWT sign/verify |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth |
| `ADMIN_EMAIL` | Marks the admin user at login |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_*` | Billing |
| `ATP_TENNIS_KEY` | api-tennis.com fixture/draw fetches |
| `ORACLE_API_KEY`, `PREDICTION_API_KEY` | `store-prediction` and oracle trigger |
| `TENNIS_ORACLE_URL`, `TENNIS_ORACLE_API_KEY` | Railway health, trigger, watchdog |
| `DISCORD_ADMIN_WEBHOOK_URL` | Watchdog / daily-trigger alerts |

`api-tennis-circuit.ts` treats billing payloads (`error: "1"`, payment-required messages), auth failures, and repeated empty syncs as circuit conditions so sync does not write partial draw rows or report a healthy empty run.

## Paused schedules and bring-up

All 8 scheduled Netlify functions are paused until the January 2027 bring-up (`netlify.toml` plus in-code `schedule` exports). While paused, those handlers remain admin-gated HTTP endpoints.

Before re-enabling crons:

1. Confirm Railway Postgres, tennis-oracle, and api-tennis.com are healthy.
2. Restore schedules in `netlify.toml` and in `keep-warm.mts`, `watchdog-background.mts`, and `daily-predictions-trigger-background.mts`.
3. Re-check that scheduled invocations succeed. In production, scheduled functions are not URL-invokable; HTTP admin gating is the live control only while crons are paused.

Do not re-enable schedules as part of documentation or unrelated code changes.
