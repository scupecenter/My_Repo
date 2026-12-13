# Client Setup — client branding and the trial period (migration 10860, contract 0.15.10860)

Settings > **Client Setup** («إعداد العميل») is the one section for everything client-related at installation, first in
Settings and never hidden behind Advanced. Its sections: **Client branding** and **Trial period** here; migration/import
and the commercial checklist join this same tab as their own sections. Both topics are admin settings, off by default;
nothing activates by itself.

## Client branding (white-label)

Set once at installation: client name, short name, primary and accent colours, footer text, support email, website, and
the surfaces the client fingerprint shows on (sign-in page, app, reports/print, emails). The logo is the existing
workspace logo of the identity (migration 0243), uploaded in this section or in Identity & themes; the design themes stay
`ui.identity` (0130) and the product name stays `ui.product_name` (0920) — one coherent branding surface, no duplicate.
Display layer only: the internal identifier never changes and is never shown to the client. While branding is on, the
client name replaces the product name on the switched-on surfaces and the colours ride as CSS variables; the public read
`GET /ui/public/client-branding` serves the fingerprint to the sign-in page.

## Trial period (demo/trial)

Settings only, no separate system: enabled, duration in days (1–365), start (enabling with no start date starts now),
demo data choice (none/sample/full, seeded at installation with the demo seed tool and recorded here), banner on/off,
banner text, banner audience (everyone/admins), warning window, and expiry behaviour (notify only / read only / block
sign-in). The derived status (disabled, not started, active, expiring, expired) with the end date and days left is read
from `GET /settings/client-setup/trial/status` and shown as a banner while the trial runs or has expired.

## Doors and guards

`GET /settings/client-setup` (signed-in read; the trial part is redacted to the disabled defaults while its audience is
admins and the caller lacks the settings read), `GET /settings/client-setup/trial/status` (the same admins-audience
redaction server-side, so the banner audience is enforced by the database, not only hidden in the UI),
`GET /ui/public/client-branding` (no session; the fingerprint only while branding is on and may show on login, otherwise
the minimal `{enabled: false, version}` — signed-in surfaces read the branding from the signed-in state instead),
`PUT /settings/client-setup/branding` and `PUT /settings/client-setup/trial`
(System Admin or an all-regions delegate of `settings` edit, reason, step-up, If-Match on the setting version, validated
in the API and again in the database, audited `client_branding_update` / `client_trial_update` with before and after).
Settings keys `client.branding` and `client.trial`, guarded like the other identity settings. No new table, permission
key, role or grant change beyond the function EXECUTE grants.
