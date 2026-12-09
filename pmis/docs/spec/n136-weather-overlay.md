# N-136: weather overlay (forecast per site)

Status: built in this PR (migration 2770, contract 0.15.2770). Source: item 10 of the feature gap study of 2026-12-02 and the owner reason that weather is a cause of tasks not finishing and of a plan being postponed. Off by default.

## What it does
An admin turns on Settings > Screens > Weather. From then on each active site that has coordinates gets a forecast of 1 to 7 days from a free source. It shows:
- **Site Map:** a Weather button (only while the overlay is on) opens a panel of the sites in view whose coming days cross a limit (heavy rain or a storm, strong wind or gusts, heat), worst first; a click opens the site card. The site card has a strip of day cards that wrap on a phone. The list view shows a small badge beside the site code while the panel is on.
- **Daily Plan:** a chip beside the site code with the forecast of the day shown (Progress: the date; Tomorrow: the next working day): icon, high, and a mark for each crossed limit.
- The credit the sources ask for is shown wherever a forecast is shown (panel, card strip, Settings).
Nothing is drawn while it is off, for a site with no forecast yet, or for a day outside the fetched days.

## Setting
`weather.config` (table `settings`, audit entity `setting`, action `weather_config_update`): `enabled` (default false), `provider` (`open_meteo` or `met_no`), `days` 1-7 (3), `refresh_minutes` 60-1440 (180), `rain_mm` 1-500 (10), `wind_kmh` 10-300 (40), `heat_c` 20-60 (42). Saved with a reason and If-Match by `admin.settings` edit for all regions, like the other settings (`admin_save_weather_config`).

## Free sources only
Nothing paid, no key, no account.
- Open-Meteo `api.open-meteo.com/v1/forecast` (https://open-meteo.com/en/terms): free for **non-commercial use only**, under 10,000 calls a day, 5,000 an hour, 600 a minute; credit CC BY 4.0. If the workspace counts as commercial use, choose MET Norway or take an Open-Meteo plan (the owner decides; the Settings page says so beside the choice).
- MET Norway `api.met.no/weatherapi/locationforecast/2.0/compact` (https://api.met.no/doc/TermsOfService): free, no key, credit required, a User-Agent that names the client (set by the job), and few calls. The cache keeps the calls low.
Both are fixed hosts. The URL is built in the server from the site's coordinates only; no text a person types reaches it, so there is no SSRF door. Redirects are not followed, there is a 10 second timeout, and a failed call leaves the old cache row in place.

## Data
- New table `site_weather` (one row per site: provider, rounded coordinates, `forecast` days as jsonb, `fetched_at`). No foreign key, so a data reset of sites never blocks on it; the job drops rows of sites that no longer exist. `REVOKE ALL FROM PUBLIC`; only `pmis_definer` has rights; `pmis_app` has none on the table. RLS is enabled with one policy for `pmis_definer` only, so every other role sees no row (deny by default; satisfies tools/check-rls.mjs without an allowlist entry).
- Functions: `weather_config_json`, `admin_save_weather_config`, `weather_due_json` (worker door), `weather_store` (worker door), `weather_forecast_json`. All owner `pmis_definer`, EXECUTE to `pmis_app`.
- The forecast of a site is public data keyed by coordinates. Visibility still follows the sites: `GET /weather/forecast` first reads the ids from `sites` under the caller's region rules and passes only those to the definer function.
- Job: `WeatherService.refresh` every 10 minutes when `JOBS_ENABLED`; up to 50 sites a run (oldest first), 200 ms apart; one `job_runs` row `weather_refresh` per run that had work. Only active sites (not started, in progress, on hold) with valid coordinates are fetched.

## Not done on purpose
- No permission key, role or grant on existing data; the one RLS policy is on the new table. The forecast door needs a signed-in person only, like the site map.
- No push notification or automatic plan change from the forecast. It informs the planner; the decision stays with them.
- No browser call to a weather host, so the content-security policy of the pages is unchanged.

## Tests
`apps/api/test/weather-providers.test.ts` (both sources parsed to the one day shape, URLs on the fixed hosts), `apps/web/src/components/weather.test.tsx` (off draws nothing, panel, card strip, Arabic, badge, settings page and the server rules in the mock).
