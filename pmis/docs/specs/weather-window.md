# [DRAFT-SPEC] N-078: Weather and access window note

Status: built in this PR (migration 0837, contract 0.15.837). Spec kept for the decisions.

## Agreed requirements
From the verified work list (N-078, source B-183): "Forecast for site coordinates on a visit plan." Area: Field. Settings location: Screens > Map. The list notes the forecast source needed a decision; the coordinator decided Open-Meteo as a configurable source in Settings.

## Decisions and source
- Approved by Ahmed on 2026-11-28 ("يبنى كله", all 109 items). Rules that apply: everything configurable in an existing Settings section (no new tab), additive only, Arabic and English everywhere, no external account.
- The mode decided by Ahmed on 2026-11-29 (relayed by the coordinator): both options exist, chosen in Settings — **off** (the default), **manual** (the office writes the weather note itself in English and Arabic; no external service is contacted) and **Open-Meteo** (the browser asks the configured forecast address for the site's own coordinates; Settings states clearly that the coordinates and the number of days are sent to that external address, and that the manual mode sends nothing anywhere).
- The mode is a setting, not code: the `map` section of the interface features (Settings > Screens > Map) gains `weather_mode` (`off` default, `manual`, `open_meteo`), `weather_note_en` and `weather_note_ar` (the manual note, at most 500 characters each), `weather_url` (the https address for open_meteo; the Open-Meteo forecast endpoint by default, so a self-hosted mirror or a provider change is a settings edit, not a release) and `weather_days` (1 to 7, default 3).
- The note shows on the field screen (the visit surface of field mode). Manual: the office note of the interface language (the other language fills in when one is empty); an empty note shows nothing. Open-Meteo: for the site chosen in the Snags tab, the browser reads the site's own coordinates (`GET /sites/{id}`, an existing door) and asks the configured address directly for the daily forecast; both reads are kept on the device like the other field reads, so the note survives a lost signal (the last read shows with its age). A site without coordinates gets a one-line note instead.
- The access rule is fixed for now (a settings sprawl serves nobody): a day is **poor access** when it rains 5 mm or more, or the rain chance is 60% or more, or the wind reaches 50 km/h; otherwise **good**. Shown as one chip per day: weekday, low–high temperature, rain when it rains, the access call.
- CSP: only the open_meteo mode contacts the configured https address; the connect-src of the deployment must allow it then (the default points at api.open-meteo.com). Flagged in the PR body.

## What was built
- Database (migration 0837): `ui_features_seed()` and `ui_features_validate(jsonb)` patched in place (idempotent), the map section gains the five keys; validated closed like the rest of the section (mode enum off/manual/open_meteo, notes at most 500 characters, https address, days 1..7). Audit row `weather_window_applied`.
- Contract 0.15.837: `UiMap` gains the five keys (required when the map section is sent, like every key of the section).
- Web: `lib/weather.ts` (the access rule, the answer parsing, the fetch); the weather card of the field screen (the manual note, or one chip per day with the access call); the Weather and access window block of Settings > Screens > Map (the mode choice, the manual note fields, or the external-service note with address and days).
- i18n EN/AR: `maps.weather_*` (settings) and `field.weather_*`, `field.w_good/w_poor` (field screen).
- Tests: API (`weather-window.test.ts`: defaults, the refused values, a saved open_meteo window and a saved manual note with the audit row; `map-tiles` and `ui-features` seeds updated and keep passing), web (`lib/weather.test.ts`: the rule, the parsing, the fetch shape; `pages/field.test.tsx`: the open_meteo card with a good and a poor day, the manual note with no external call, nothing when off; `settings/MapSettings.test.tsx`: the mode choice defaults, the external-service note, both saves). Mock: the map section validation mirrors the database.
- Relations map: unchanged (no table, no relation).
