# Stripe setup

Runtime checkout reads price IDs from environment variables. The IDs below are the values previously recorded in `CLAUDE.md`; confirm they still match the Stripe Dashboard and Netlify env before relying on them.

## Environment

```
STRIPE_SECRET_KEY=sk_test_... or sk_live_...
STRIPE_PUBLISHABLE_KEY=pk_test_... or pk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_BASELINE=price_1TBMAKGgeIhl3BWfwctDT6h8
STRIPE_PRICE_ALL_COURT=price_1TBMAiGgeIhl3BWf2qw5KuRq
STRIPE_PRICE_TREE_TOP=price_1TBMBAGgeIhl3BWfRh2JuM2n
```

`STRIPE_PUBLISHABLE_KEY` is listed for Dashboard/client setup; the current Netlify checkout handler uses the secret key and hosted Checkout, not a publishable key in function code.

## Flow

1. Signed-in user chooses a tier in `SubscriptionModal`.
2. `POST /api/stripe-checkout` creates a Checkout session (`stripe-checkout.ts`).
3. Success redirects to `/main?subscription=success`; cancel to `/main?subscription=cancelled`.
4. Stripe sends `POST /api/stripe-webhook`.
5. The webhook updates `users.subscription_tier`, `subscription_status`, and Stripe IDs.

Active subscribers open `POST /api/stripe-portal` instead of checking out again.

## Endpoints

| Endpoint | Auth | Purpose |
|----------|------|---------|
| `/api/stripe-checkout` | Signed-in session | Create Checkout session |
| `/api/stripe-portal` | Signed-in session | Create Customer Portal session |
| `/api/stripe-webhook` | Stripe signature | Apply subscription events |
| `/api/subscription-limits` | Public | Remaining spots |

Checkout returns 403 for complimentary users and when `subscription_limits.current_total >= total_cap`. An already-active subscriber gets an error with `redirect: 'portal'`.

## Tiers and statuses

| Tier key | UI name | Price shown in UI |
|----------|---------|-------------------|
| `baseline` | Baseline | $29/mo |
| `all_court` | All-Court | $79/mo |
| `tree_top` | Tree Top | $199/mo |

| Status | Meaning in this app |
|--------|---------------------|
| `trial` | Trial access (`trial_end` default 7 days) |
| `active` | Paid subscription active |
| `past_due` | Payment failed; UI shows a payment warning |
| `cancelled` | Subscription ended |
| `expired` | Trial ended, no subscription |
| `comp` | Complimentary access |

## Webhook

- Production URL: `https://swingtree.ai/api/stripe-webhook`
- Events handled in `stripe-webhook.ts`: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_failed`
- Missing or invalid `stripe-signature` → 400, no database write

Local forwarding:

```bash
stripe listen --forward-to localhost:8888/api/stripe-webhook
```

Put the printed `whsec_...` value in `.env` as `STRIPE_WEBHOOK_SECRET`.

## Customer Portal

Configure in Stripe Dashboard → Settings → Billing → Customer Portal. The previous `CLAUDE.md` recorded: update payment method, cancel, and switch among the three tiers enabled; pause disabled. Confirm those settings in the Dashboard; this repo does not encode Portal configuration.

## Test cards

Use any future expiry and any 3-digit CVC.

| Card | Result |
|------|--------|
| `4242 4242 4242 4242` | Success |
| `4000 0000 0000 0341` | Attach succeeds, charge fails |
| `4000 0000 0000 9995` | Immediate decline |
| `4000 0025 0000 3155` | Requires 3D Secure |

## Users table columns used by billing

`stripe_customer_id`, `stripe_subscription_id`, `subscription_tier`, `subscription_status` (see `db/setup-auth-tables.js`).

`subscription_limits`: `total_cap` (schema default 3000), `current_total`.
