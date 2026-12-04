# N-136: weather overlay per site (free sources, off by default)

Spec note for PR #1931, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-136: weather overlay per site (free sources, off by default)
- Base branch: `main`
- Size: 31 files changed, 1623 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 4910_weather_overlay.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/weather (`apps/api/src/weather/weather.controller.ts`)
- PUT /settings/weather (`apps/api/src/weather/weather.controller.ts`)
- GET /weather/forecast (`apps/api/src/weather/weather.controller.ts`)

## Contract paths added
- /settings/weather
- /weather/forecast

## Schema models added
- none

## Settings keys referenced
- tstd.settings_updated
- settings.audited
- common.save
- common.cancel

## Strings added (key names)
- en (35): section_screens_weather, title, none_yet, panel_title, panel_count, all_clear, more, clear, partly, cloudy, fog, rain, storm, snow, dust, wind, heat, note, enabled, provider, p_open_meteo, p_met_no, n_open_meteo, n_met_no, days
- ar (35): section_screens_weather, title, none_yet, panel_title, panel_count, all_clear, more, clear, partly, cloudy, fog, rain, storm, snow, dust, wind, heat, note, enabled, provider, p_open_meteo, p_met_no, n_open_meteo, n_met_no, days

## Tests added
- weather providers (`apps/api/test/weather-providers.test.ts`)
- builds urls on the fixed hosts from numbers only (`apps/api/test/weather-providers.test.ts`)
- maps WMO codes (`apps/api/test/weather-providers.test.ts`)
- maps MET symbols (`apps/api/test/weather-providers.test.ts`)
- reads an Open-Meteo daily block and ignores a wrong shape (`apps/api/test/weather-providers.test.ts`)
- folds MET Norway steps into days (Tripoli time, m/s to km/h, rain counted once) (`apps/api/test/weather-providers.test.ts`)
- weather overlay rules (`apps/web/src/components/weather.test.tsx`)
- marks heavy rain, a storm, strong wind (gusts too) and heat by the limits of Settings (`apps/web/src/components/weather.test.tsx`)
- weather on the site map (`apps/web/src/components/weather.test.tsx`)
- draws nothing while the overlay is off (the default) (`apps/web/src/components/weather.test.tsx`)
- on: a Weather button opens the risk panel with only the site that crosses a limit; the site card shows the days and the credit (`apps/web/src/components/weather.test.tsx`)
- Arabic: the panel and the card are translated and the numbers stay left to right (`apps/web/src/components/weather.test.tsx`)
- weather badge (Daily Plan row) (`apps/web/src/components/weather.test.tsx`)
- shows the chosen day with its risk, and nothing for a day without a forecast (`apps/web/src/components/weather.test.tsx`)
- weather settings (`apps/web/src/components/weather.test.tsx`)
- is off by default; switching it on and choosing MET Norway saves with a reason and moves the version (`apps/web/src/components/weather.test.tsx`)
- the server refuses a bad source, days, interval or limit, a missing reason and a stale version (`apps/web/src/components/weather.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/4910_weather_overlay/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/weather/weather.controller.ts`
- `apps/api/src/weather/weather.providers.ts`
- `apps/api/src/weather/weather.schema.ts`
- `apps/api/src/weather/weather.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/weather.ts`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/WeatherBadge.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/weather.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WeatherSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/4910_weather_overlay.sql`
Tests:
- `apps/api/test/weather-providers.test.ts`
- `apps/web/src/components/weather.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-weather-overlay.md`
- `docs/customer/weather-overlay.md`
- `docs/ops/data-reset.md`
- `docs/reference/relations-map.md`
- `docs/specs/n136-weather-overlay.md`
