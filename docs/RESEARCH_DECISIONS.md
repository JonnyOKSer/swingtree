# Research decisions

Decision log consolidated from the former root files `RESEARCH.md` (last updated March 20, 2026) and `RESEARCH-FIRST-SET.md` (March 2026). Figures below are copied from those notes. They are not new measurements. Where a claim needs a live sample, this log says so and does not invent a replacement number.

## Needs tennis-oracle retrospective data

These items were written as research recommendations or approximate correlations. Confirming them requires graded predictions and first-set outcomes from tennis-oracle / the shared prediction log. This repository does not currently store those retrospective sample sizes in markdown.

| Claim in the March 2026 first-set note | What is documented | What is missing |
|----------------------------------------|--------------------|-----------------|
| `first_set_results` coverage | “200K+ matches” | Exact row count, date range, and query |
| Break-point features | Estimated +2–4% exact-score accuracy | Before/after accuracy and n |
| First-set momentum features | Estimated +1–3% overall, +5% on finals | Before/after accuracy and n |
| Hierarchical Markov model | Estimated +3–5% exact-score accuracy | Before/after accuracy and n |
| Monte Carlo simulation | Estimated +5–8% with momentum modeling | Before/after accuracy and n |
| First-set margin vs match length | Approximate percentages (~85% / ~15% through ~62% / ~38%) | Sample sizes and the dataset used |
| Wang & Drekic (2026) | Paper cited as ~70% match-outcome accuracy | Not an ASHE measurement |

Do not treat the estimated lifts or the correlation table as the live ASHE track record. The live record is served from graded rows (`/api/results`, `/api/pedigree-stats`).

The first-set note also described the local tennis-oracle tree at `/Users/jonathan/Documents/My Projects/Code/tennis-oracle`. That path is a workstation location from the original note, not a path in this repository.

## First-set modeling (March 2026)

Source: former `RESEARCH-FIRST-SET.md`.

The note said tennis-oracle then implemented four first-set models: first-set winner, first-set correct score (7 categories: 6-0, 6-1, 6-2, 6-3, 6-4, 7-5, 7-6), first-set tiebreak, and first-set over/under 9.5. It named these tennis-oracle files: `model/first_set_train.py`, `features/first_set_features.py`, `agent/build_first_set_stats.py`, `model/predict.py`. Those files are not in this repository.

Documented first-set features: `first_set_win_pct`, `comeback_rate`, `avg_first_set_games`, `first_set_tiebreak_pct`, `slow_starter_flag`, plus standard match features (ELO, surface ELO, H2H, form, serve stats, physical attributes, tournament context).

Documented limitations: no point-level model; all 6-4 scores treated alike; serve stats not converted to game-win probabilities; break-point conversion unused; games treated as independent.

Recommendations, in the original ROI order:

1. Break-point conversion features — low effort (50–100 LOC), estimated +2–4%
2. First-set momentum / nervousness features — low effort (50–100 LOC), estimated +1–3%
3. Hierarchical point-game-set Markov model (Klaassen-Magnus / O'Malley) — medium effort (200–300 LOC), estimated +3–5%
4. Monte Carlo point-by-point simulation — high effort (400–600 LOC), estimated +5–8% with momentum

The note’s O'Malley example: for serve-point win probability `p = 0.65`, game-win probability `G(0.65) = 0.82`. That is a formula illustration, not an ASHE backtest.

Proposed implementation order in the original note: break-point and variance features first; then O'Malley game probability and a set-state Markov chain; then Monte Carlo; then optional Grand Slam point-by-point data.

Data the note marked as already in ASHE: first/second serve percentages, break points saved/faced, `first_set_results`, `first_set_player_stats`. Data it marked as needing computation: break points created, conversion rate, first-set games variance, surface-specific serve stats. Data it marked as new sources: Sackmann `tennis_slam_pointbypoint`, in-match serve speed, weather.

Academic references kept from the note: Klaassen & Magnus; O'Malley; Wang & Drekic (2026); Ingram; momentum EWMA preprint; Nature Scientific Reports break-point momentum paper.

## Other research bookmarks (March 2026)

Source: former `RESEARCH.md`.

### Superpowers plugin — researched March 17, 2026

Status then: evaluate after the Miami Open. The note described obra/superpowers as a 7-phase agent workflow (brainstorm, worktrees, plan, implement, test, review, finish) and recorded 42,000+ GitHub stars as of that research date. Recommendation: useful for larger tested features; overkill for small UI fixes. No later decision is recorded in this repo.

### B2C social listening — researched March 17, 2026

Status then: try a Devi trial, then consider a custom agent after Miami. Tools compared: Devi ($19/mo), Redreach (~$29/mo), AiLeads ($19/mo), SubSignal (~$25/mo). A custom “ASHE Lead Scout” was estimated at ~$115/mo (X API Basic $100, Claude ~$10–20, Railway ~$5). The note said architecture was stubbed at `tennis-oracle/agent/lead_scout/`. That path is not in this repository; confirm it in tennis-oracle before treating the stub as present.

### SofaScore as a data source — researched March 20, 2026

Status then: keep ESPN as the fallback; consider RapidAPI SofaScore (~$10–20/mo, note also said ~$10–50/mo) if ESPN is insufficient. Direct SofaScore fetches were recorded as CloudFlare-blocked (403) with aggressive rate limits (community guidance of 25–30 second delays). No later switch is recorded in this repo.

## Decision table

| Date | Topic | Decision recorded | Rationale recorded |
|------|-------|-------------------|--------------------|
| 2026-03-17 | Superpowers plugin | Evaluate post-Miami | Avoid changing workflow mid-tournament |
| 2026-03-17 | B2C lead gen | Devi trial, custom agent post-Miami | Validate before building |
| 2026-03-20 | SofaScore | Bookmark RapidAPI option | ESPN working; SofaScore richer but anti-bot heavy |
| 2026-03 | First-set model | Start with break-point features, then hierarchical models | Original note’s ROI ranking; lifts unconfirmed here |

No post-March 2026 decision updates were present in the source files.
