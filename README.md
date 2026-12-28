# ASHE (swingtree.ai)

Tennis prediction product. This repository is the React + Netlify Functions app. Model training and daily prediction runs live in the separate `tennis-oracle` Railway service.

## Develop

```bash
npm install
npm run lint
npm run typecheck:functions
npm test
npm run build
```

Full local stack: `netlify dev`.

## Docs

- [`CLAUDE.md`](CLAUDE.md) — architecture, commands, paused schedules
- [`docs/PRODUCT.md`](docs/PRODUCT.md) — product flows
- [`docs/SECURITY.md`](docs/SECURITY.md) — API auth inventory
- [`docs/STRIPE.md`](docs/STRIPE.md) — billing setup
- [`.claude/skills/verify/SKILL.md`](.claude/skills/verify/SKILL.md) — post-change verification

Production: https://swingtree.ai
