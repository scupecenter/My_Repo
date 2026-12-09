# [DRAFT-SPEC] N-078: Weather and access note on the field screen

Status: built in this PR (migration 0837, contract 0.15.837), on top of the weather overlay (N-136, migration 2770, setting `weather.config`).

## Requirements
From the work list (N-078, source B-183): "Forecast for site coordinates on a visit plan." Area: Field. Settings location: Screens > Map.

## Design
- One weather lib (`lib/weather.ts`) and one weather setting (`weather.config`, Settings > Screens > Weather). This PR adds no second forecast source, no second lib and no call from the browser to a weather host, so the Content-Security-Policy is unchanged.
- The `map` section of the interface features gains `weather_mode` (`off` default, `manual`, `forecast`), `weather_note_en` and `weather_note_ar` (the manual note, at most 500 characters each).
- The note shows on the field screen for the site chosen in the Snags tab. Manual: the office note of the interface language (the other language fills in when one is empty); an empty note shows nothing and no service is contacted. Forecast: the days of that site from the server forecast cache (`GET /weather/forecast`), one chip per day with weekday, low and high temperature, rain when it rains, and the access call. It shows only while the weather overlay is on; the provider credit shows with it.
- The access call uses the thresholds of the weather setting: a day is poor access when heavy rain (or a storm) or strong wind crosses them; heat alone does not block access.
- The read is kept on the device like the other field reads, so a lost signal shows the last copy with its age.

## What was built
- Migration 0837 patches `ui_features_seed()` and `ui_features_validate(jsonb)` in place and idempotently. No table, no permission change. Audit row `weather_window_applied`.
- Contract 0.15.837: `UiMap` gains the three keys.
- Web: the field note, and the Weather and access block of Settings > Screens > Map. i18n EN and AR.
- Tests: API (`weather-window.test.ts`), web (`lib/weather.test.ts`, `pages/field.test.tsx`, `settings/MapSettings.test.tsx`).
