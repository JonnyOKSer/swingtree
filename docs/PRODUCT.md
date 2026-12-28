# ASHE product overview

ASHE (swingtree.ai) is a tennis prediction product. This repository serves the web app, auth, subscriptions, draws, and public track-record pages. Match predictions are produced by the separate `tennis-oracle` Railway service and stored in the shared Postgres database.

## What users can do

| Route | Who | What it does |
|-------|-----|----------------|
| `/` | Public | Landing page. Google sign-in, or redeem an access code then sign in. |
| `/main` | Signed in | Menu, live ticker, subscribe/manage, value-alert toggle. |
| `/predict` | Signed in | World map of tournaments; opening a tournament loads the draw sheet. |
| `/results` | Public page | Track record from `GET /api/results`. |
| `/pedigree` | Signed in | Live graded record from `GET /api/pedigree-stats`, with sample sizes. |
| `/admin` | Admin | Users, access codes, tiers, draw sync, prediction trigger, reconcile, accuracy. |
| `/privacy`, `/terms` | Public | Legal pages. |

Unauthenticated visits to signed-in routes redirect to `/`. Non-admin visits to `/admin` redirect to `/main`.

## Core flows

### Public ticker, tournaments, and results

- `GET /api/ticker` feeds the main-menu ticker and the draw-sheet ticker.
- `GET /api/tournaments` feeds the Predict world map.
- `GET /api/results` feeds the Proof/Results page.
- `GET /api/subscription-limits` feeds remaining-spot copy in the subscription modal.

These four reads do not require a session.

### Sign-in and trial

1. `GET /api/auth-google` starts Google OAuth and sets an `oauth-state` cookie.
2. Optional: `POST /api/auth-code` validates an `ASHE-XXXX-XXXX` access code and stores it in a short-lived cookie.
3. `GET /api/auth-callback` (also exposed as `/.netlify/functions/auth-callback`) creates or updates the user and sets `ashe-session`.
4. New users without a redeemed code start on a 7-day trial (`users.trial_end` default in `db/setup-auth-tables.js`). Trial access matches Tree Top flags in `src/lib/tierAccess.ts`.
5. `GET /api/auth-session` returns the signed-in user. `POST /api/auth-logout` clears the cookie.

Admin status is `users.is_admin`, set when the Google email matches `ADMIN_EMAIL`.

### Subscriptions

Paid tiers advertised in `SubscriptionModal`:

| Tier | Price shown | Access (from `src/lib/tierAccess.ts`) |
|------|-------------|----------------------------------------|
| Baseline | $29/mo | Grand Slams, Masters/1000s, and Finals; match-winner predictions |
| All-Court | $79/mo | All tournaments; first-set winner, O/U 9.5, divergence |
| Tree Top | $199/mo | All-Court plus first-set correct score, disruption, early access, parlays |

Checkout is `POST /api/stripe-checkout`. Active subscribers use `POST /api/stripe-portal`. Stripe webhooks update `subscription_tier` and `subscription_status`. Complimentary (`comp`) users cannot check out. A member cap lives in `subscription_limits` (schema default 3000). Details: [`STRIPE.md`](STRIPE.md).

Statuses used in session payloads: `trial`, `active`, `past_due`, `cancelled`, `expired`, `comp`.

### Draws and predictions

The Predict page loads `GET /api/draw/:slug` after sign-in. The server enforces tournament access for the session tier. `GET /api/drawsheet` returns the same class of draw-plus-prediction payload and also requires a session.

Predictions arrive from tennis-oracle via `POST /api/store-prediction` (admin session or API key). Draw rows are synced from api-tennis.com; results and live status also use ESPN and the local database.

### Admin controls

The admin page calls admin-gated APIs to list users, generate access codes, set tiers, inspect draw sync, trigger tennis-oracle predictions, reconcile, and read accuracy / model-comparison / wagering stats. See [`SECURITY.md`](SECURITY.md).

## Boundary with tennis-oracle

| This repo | tennis-oracle |
|-----------|----------------|
| React UI, OAuth, Stripe, admin tools | Model training and daily prediction runs |
| Draw sync, capture, reconcile HTTP handlers | Railway crons and `/trigger`, `/health`, `/cron/status` |
| Public ticker / results / pedigree reads | Writes prediction rows consumed by this app |

Keep-warm, watchdog, and the daily predictions trigger in this repo exist to ping or recover the Railway service. Those Netlify schedules are paused until the January 2027 bring-up.

## Related docs

- [`../CLAUDE.md`](../CLAUDE.md) — developer commands and operational state
- [`SECURITY.md`](SECURITY.md) — endpoint auth inventory
- [`STRIPE.md`](STRIPE.md) — billing setup
- [`../BRAND.md`](../BRAND.md) — visual and voice guidelines
