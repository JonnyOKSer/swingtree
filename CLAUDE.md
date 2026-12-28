# ASHE (swingtree.ai)

Developer and agent guide for this repository.

## Architecture

This repo (`swingtree`) is the product surface:

- Frontend: React + TypeScript + Vite (`src/`)
- API: Netlify Functions (`netlify/functions/`), routed as `/api/*`
- Database: PostgreSQL via `DATABASE_URL` (ops notes refer to Railway Postgres)
- Auth: Google OAuth 2.0, HTTP-only `ashe-session` JWT cookie
- Payments: Stripe Checkout, Customer Portal, and signed webhooks

`tennis-oracle` is a separate Railway Python service. It owns model training/inference and model-side crons. This repo stores draws and results, serves the UI, and can trigger or monitor tennis-oracle over HTTP (`TENNIS_ORACLE_URL`, default `https://agent-production-765b.up.railway.app`).

## Commands

```bash
npm install
npm run lint
npm run typecheck:functions
npm test
npm run build
```

Local full stack: `netlify dev`. Node 20 matches `netlify.toml`. CI (`.github/workflows/ci.yml`) runs the four checks above.

After a change, follow [`.claude/skills/verify/SKILL.md`](.claude/skills/verify/SKILL.md).

## Operational state (December 2026)

All 8 Netlify scheduled functions are intentionally paused until the January 2027 bring-up. Schedules in `netlify.toml` and the in-code `schedule` exports in `keep-warm.mts`, `watchdog-background.mts`, and `daily-predictions-trigger-background.mts` stay commented out. Do not re-enable them while Railway Postgres, tennis-oracle, or api-tennis.com are offline.

`netlify/functions/api-tennis-circuit.ts` classifies billing, auth, and empty-sync failures so draw sync does not treat a billing payload or empty `result` as a healthy zero-row sync.

While paused, previously scheduled handlers are ordinary HTTP endpoints and stay admin-gated. Bring-up must restore both `netlify.toml` and in-code schedules, then re-check that scheduled invocations still succeed.

## Docs

- Product: [`docs/PRODUCT.md`](docs/PRODUCT.md)
- Security surface: [`docs/SECURITY.md`](docs/SECURITY.md)
- Stripe setup: [`docs/STRIPE.md`](docs/STRIPE.md)
- Research decisions: [`docs/RESEARCH_DECISIONS.md`](docs/RESEARCH_DECISIONS.md)
- Universal IDs: [`docs/UNIVERSAL_IDENTITY_PLAN.md`](docs/UNIVERSAL_IDENTITY_PLAN.md)
- Retrospective plan: [`docs/RETROSPECTIVE_SYSTEM_PLAN.md`](docs/RETROSPECTIVE_SYSTEM_PLAN.md)
- Brand: [`BRAND.md`](BRAND.md)

## Environment

Set in Netlify and `.env` for local dev. Do not commit secrets.

`DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `JWT_SECRET`, `ADMIN_EMAIL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_BASELINE`, `STRIPE_PRICE_ALL_COURT`, `STRIPE_PRICE_TREE_TOP`, `ATP_TENNIS_KEY`, `ORACLE_API_KEY`, `PREDICTION_API_KEY`, `TENNIS_ORACLE_URL`, `TENNIS_ORACLE_API_KEY`, `DISCORD_ADMIN_WEBHOOK_URL`.

Push to `main` triggers Netlify auto-deploy. Production: https://swingtree.ai
