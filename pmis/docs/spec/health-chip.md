# Health chip — one source (M5-6, v2)

## Decision (settled, rule 3 / decision 30)

One source: the dashboard rollup's own health computation, served by ONE
endpoint, `GET /dashboard/health` (contract 0.15.1310). The site chip, the
project chip, the portfolio rollup and the dashboard card all read the SAME
number with the SAME HealthBands. There is no second computation anywhere:
the endpoint runs the same `GET /dashboard` rollup (the same `dash_overview`
call, the same 30 s cache, the same rights and region scope) and returns only
its health slice.

## What the endpoint returns (`DashboardHealthRollup`)

- `score`, `band`, `bands`, `components`, `formula_version`,
  `draft_factors` — exactly the `health` object of `GET /dashboard`, so the
  chip number equals the dashboard card number by construction. The API test
  `dashboard-health.test.ts` proves the equality live for the same caller.
- `by_region` — one row per region of the rollup: `region_id`, `region_name`,
  `region_name_ar`, `sites_total`, `score`, `band` (the rollup's own
  per-region score and band, not a recomputation).
- `portfolio_score` — the portfolio rollup: the region scores of the same
  rollup weighted by their sites (null when no region has a score).
- `computed_at` — when the rollup figures were read.

The bands are the `health_score` context of the one thresholds store
(`rag.thresholds`, Settings > RAG thresholds, #1944; green 85 / amber 70 by
default, carried over from the old HealthBands setting), read resolved and
carried inside the payload as `bands`. Until #1944 lands, the rollup's own
bands stand — the same numbers the context carries over. No colour is ever hardcoded in a chip
(`lib/healthBands.ts`: `bandForScore`, `HEALTH_BAND_TONE` — the same tones
as the dashboard card).

## Where the chip appears

- Site page header only (`SiteHealthChip` in `pages/Site.tsx`): the health
  score of the site's region. Chips in site/company list rows are the named
  follow-up R2-15b (needs an aggregate endpoint, not one request per row) —
  not in this build.
- Project chip (`ProjectHealthChip`): the rollup score itself.
- Portfolio rollup (`PortfolioHealthRollup`): the portfolio score plus one
  chip per region, all from the same endpoint.

## Hiding rules

- The personal `health_chip` switch in `UI_EXTRAS` (Settings > Screens >
  Interface > On this device) hides the chip. On by default: showing a
  number is display only, no action.
- No dashboard right, or a region with no score yet: nothing is shown — never
  a grey misleading chip.
- Colour + number together, never colour alone; keyboard-readable
  `aria-label`; links to `/dashboard`; hidden from print.

## Files

- API: `dashboard.service.ts` (`health()`), `dashboard.controller.ts`
  (`GET /dashboard/health`), `test/dashboard-health.test.ts`.
- Contract: `contracts/openapi.yaml` (`/dashboard/health`,
  `DashboardHealthRollup`), `apps/web/src/api/schema.d.ts` (generated shape,
  hand-added to match `gen:api` output; regenerate with `pnpm gen:api` to
  confirm).
- Web: `api/dashboardHealth.ts` (`useDashboardHealth`),
  `components/HealthChip.tsx`, `lib/healthBands.ts`, `lib/uiExtras.ts`
  (`health_chip`), `pages/Site.tsx`, `components/healthChip.test.tsx`,
  `mocks/handlers.dashboard.ts`, `mocks/realApi.ts`, `i18n/en.json`,
  `i18n/ar.json`.
