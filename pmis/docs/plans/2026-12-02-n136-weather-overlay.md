# Plan: N-136 weather overlay

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.

Spec: `docs/specs/n136-weather-overlay.md`. Migration 2770 (range 2770-2789), contract 0.15.2770.

1. Setting and cache (db/sql/2770 + prisma mirror, byte identical): `weather.config`, table `site_weather`, five definer functions.
2. API (`apps/api/src/weather`): schema, service with the refresh job, controller (`/settings/weather`, `/weather/forecast`), registered in `app.module.ts`. Two pure parsers, tested without a network.
3. Contract: paths, schemas, changelog line; `schema.d.ts` regenerated.
4. Web: `api/weather.ts`, `lib/weather.ts` (limits), `components/WeatherBadge.tsx` (badge, strip, panel, credit), Site Map button and panel and card strip, Daily Plan chip, Settings > Screens > Weather.
5. Mock handlers, EN and AR keys, where-used text, tests, docs, Arabic changelog fragment, handover and relations-map lines.

Reuse: the `settings` table and audited definer pattern (warranty default months), the job and `job_runs` pattern (outbound sender), the site map card and Daily Plan row. No second settings store, no second map.
Later, if the owner wants it: a per-site override of the coordinates used, a weather reason prefilled in the Daily Plan delay field.

## Done (verified 2026-12-09)

- Setting and cache with five definer functions: migration 2770_weather_overlay (weather.config, site_weather).
- API module with the refresh job and the two routes, parsers tested without a network: apps/api/src/weather/ (controller, service, providers, schema).
- Contract paths, schemas and changelog line: contracts/openapi.yaml and the regenerated schema types.
- Web badge, strip, panel and credit, map button, daily-plan chip and the settings screen: apps/web/src/components/WeatherBadge.tsx, apps/web/src/api/weather.ts, apps/web/src/lib/weather.ts, apps/web/src/pages/settings/WeatherSettings.tsx.
- Mock handlers, EN and AR keys, tests and docs: the weather web files and docs.
