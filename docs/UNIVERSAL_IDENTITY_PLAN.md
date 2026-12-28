# Universal identity plan

Canonical plan merged from the former `docs/UNIVERSAL_IDENTITY_PLAN.md` and `docs/UNIVERSAL_ID_SYSTEM_PLAN.md` files. Implementation has not landed in this repository. Paths under `tennis-oracle/` refer to the separate model repo.

## Source-plan disagreements

The two source documents overlapped and did not agree on every detail. Resolve these before coding:

| Topic | `UNIVERSAL_IDENTITY_PLAN.md` | `UNIVERSAL_ID_SYSTEM_PLAN.md` |
|-------|------------------------------|-------------------------------|
| Timing | After Miami Open 2026 (late March / early April) | Post-Miami Open 2025; created March 2025 |
| Player ID | `LASTNAME-FIRSTNAME` (e.g. `NADAL-RAFAEL`) | `LASTNAME-FIRSTNAME-BIRTHYEAR` (e.g. `SINNER-JANNIK-2001`) |
| Match ID example | `ATP\|2026\|INDIAN-WELLS\|R32\|NADAL-RAFAEL\|SINNER-JANNIK` | Includes birth year on each player |
| Tournament year in examples | 2026 | 2025 |
| ESPN player key | Player slug (`novak-djokovic`) | Player name (`Jannik Sinner`) |
| Sackmann player key | Integer `player_id` (`104925`) | Player name |
| Historical backfill | Before 2025 out of scope | Focus on 2025+; deep history out of scope |
| Birth year | Not required for the ID | Required; may need ATP/WTA or Sackmann |

Until those choices are confirmed, treat tournament IDs as `TOUR|YEAR|SLUG` (both plans agree) and treat player/match formats as undecided.

## Goal

Give tournaments, players, and matches stable IDs so api-tennis, ESPN, Sackmann, and later sources can join without fuzzy name matching.

Both plans described the current match key as:

```
{tournament_key}_{round}_{sorted_player1}_{sorted_player2}
Example: 2659_R32_nadal_sinner
```

Problems recorded: api-tennis integer keys are not portable; player tokens are lowercase slugs; no year on the key.

## Current state recorded in the source plans

These table and file notes come from the March 2025 / 2026 plans. Re-verify against the live database and tennis-oracle before migrating.

- `tournaments` — plans said 130+ seeded rows with `slug`, `name`, `tour`, `category`
- `tournament_aliases` — variant names to canonical slugs (example given: “BNP Paribas Open” → `indian-wells`)
- `draw_matches` — `tournament_key` (api-tennis integer) + `tournament_name`
- `players` — `player_id`, `name`; identity plan also listed `tour`, `player_elo`, `player_disruption_scores`
- `prediction_log` — player names as strings

| Source | Tournament key (plans) | Player key (plans disagreed) |
|--------|------------------------|------------------------------|
| api-tennis | Integer, e.g. `2659` | Integer, e.g. `12345` |
| ESPN | Numeric ID, “not stored” | Name or slug |
| Sackmann | `tourney_name`, e.g. `Indian Wells` | Name or integer `player_id` |
| Internal DB | Serial `tournament_id` | Serial `player_id` |

Name-variation issues recorded: diacritics (`Świątek` / `Swiatek`), abbreviations (`A.` / `Alexander`), hyphenated surnames, marriage name changes, Jr/Sr suffixes.

## Tournament IDs

Format agreed by both plans:

```
TOUR|YEAR|SLUG
```

Examples used in the plans: `ATP|2026|INDIAN-WELLS`, `WTA|2026|MIAMI-OPEN`, `ATP|2025|AUSTRALIAN-OPEN`.

Proposed schema (additive):

```sql
ALTER TABLE tournaments
ADD COLUMN universal_id VARCHAR(100) UNIQUE;

CREATE TABLE tournament_external_ids (
    id SERIAL PRIMARY KEY,
    universal_id VARCHAR(100) REFERENCES tournaments(universal_id),
    source VARCHAR(50) NOT NULL,
    external_id VARCHAR(100) NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(source, external_id)
);

ALTER TABLE draw_matches
ADD COLUMN universal_tournament_id VARCHAR(100);
```

Resolver sketched for `tennis-oracle/agent/tournament_resolver.py`: resolve `(source, identifier, year)` to `universal_id`; reverse-lookup external IDs; fall back to alias then fuzzy match.

Key files named in the plans: `tennis-oracle/agent/tournament_data.py`, `espn_ingest.py`, `sackmann.py`, and this repo’s `netlify/functions/draw.ts`.

## Player IDs

Shared rules from the identity plan: uppercase ASCII, diacritics normalized, hyphenated surnames preserved, no Jr/Sr/III, common first name rather than legal name.

Birth year remains the open choice (see disagreements). The ID-system plan added `players.birth_year` and used `0000` when birth year was missing.

Proposed schema:

```sql
ALTER TABLE players
ADD COLUMN universal_id VARCHAR(100) UNIQUE;

CREATE TABLE player_aliases (
    id SERIAL PRIMARY KEY,
    universal_id VARCHAR(100) NOT NULL,
    alias_name VARCHAR(200) NOT NULL,
    source VARCHAR(50),
    UNIQUE(alias_name, source)
);

CREATE TABLE player_external_ids (
    id SERIAL PRIMARY KEY,
    universal_id VARCHAR(100) NOT NULL,
    source VARCHAR(50) NOT NULL,
    external_id VARCHAR(100) NOT NULL,
    UNIQUE(source, external_id)
);
```

Resolver sketched for `tennis-oracle/agent/player_resolver.py`: external ID, then alias, then normalized name, then fuzzy match. The identity plan also sketched seeding top ATP/WTA players with aliases.

Name normalization cases recorded: `Jannik Sinner`, `J. Sinner`, `SINNER J.`, `Sinner, Jannik`.

## Match IDs

Compose after tournament and player IDs exist. Sort player IDs alphabetically.

```
{tournament_universal_id}|{round}|{player1_universal_id}|{player2_universal_id}
```

Example shape (player format still open):

```
ATP|2026|INDIAN-WELLS|R32|<player>|<player>
```

The ID-system plan added `universal_match_id` on `draw_matches` and `prediction_log`, plus a `MatchIdBuilder` in `tennis-oracle/agent/match_id_builder.py`. Join goal:

```sql
SELECT dm.*, pl.*
FROM draw_matches dm
LEFT JOIN prediction_log pl ON dm.universal_match_id = pl.universal_match_id
```

Ingest sketch from the ID-system plan: api-tennis `tournament_key` + abbreviated names → tournament resolver → player resolver → match ID → write universal columns on `draw_matches`.

## Implementation order

1. Confirm player-ID format, year scope, and source-key inventory against live data.
2. Additive schema: universal columns, external ID tables, alias table, indexes.
3. Resolvers in tennis-oracle; dual-write old and new IDs.
4. Update ingest (`draw_sync`), prediction writes, and reconcile to populate universal IDs.
5. Update this repo’s `draw.ts`, `ticker.ts`, and `results.ts` joins once IDs are populated.
6. Backfill, then switch reads, then deprecate old keys after a verification period.

The identity plan recommended tournaments first, then players. The ID-system plan treated all three entity types as one rollout.

## Migration and verification

Both plans: additive columns first, dual-write, backfill, migrate queries, optional later drop of old columns. Old match keys keep working during transition.

Verification recorded: resolver unit tests; pipeline tests from api-tennis ingest through ticker/draw; Pedigree/Results still consistent; historical rows still reachable.

## Out of scope in the source plans

- The Odds API (design should leave room for it)
- User-facing display of universal IDs
- Doubles (identity plan: singles only)
- Deep historical backfill before the chosen year cutoff

## Risk

Identity plan: medium. ID-system plan: medium-high, mainly because player birth year may be missing. Mitigations recorded: phased dual-write, keep fuzzy fallback in resolvers, additive changes first.

## Resume prompt

```
Implement the universal identity plan in docs/UNIVERSAL_IDENTITY_PLAN.md.

Confirm the open choices first: player ID with or without birth year,
year scope, and current source keys. Then add resolvers, mapping tables,
and dual-write universal IDs for tournaments, players, and matches.
Keep backward compatibility until reads have been migrated and verified.
```
