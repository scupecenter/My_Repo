# Client Setup — client branding, the trial period, and the system footer (migrations 10860 and 12230, contracts 0.15.10860 and 0.15.12230)

Settings > **Client Setup** («إعداد العميل») is the one section for everything client-related at installation, first in
Settings and never hidden behind Advanced. Its sections: **Client branding**, **Trial period**, and **System footer** here; migration/import
and the commercial checklist join this same tab as their own sections. Branding and trial are admin settings, off by default;
nothing activates by itself.

## Client branding (white-label)

Set once at installation: client name, short name, primary and accent colours, footer text, support email, website, and
the surfaces the client fingerprint shows on (sign-in page, app, reports/print, emails). The logo is the existing
workspace logo of the identity (migration 0243), uploaded in this section or in Identity & themes; the design themes stay
`ui.identity` (0130) and the product name stays `ui.product_name` (0920): the client name is stored separately in
`client.branding` and is never written into the product name, so a surface switched off (or branding off) shows the
product name again exactly as it was. Display layer only: the internal identifier never changes and is never shown to
the client. While branding is on for a surface, the client name replaces the product name there, the colours ride as
CSS variables consumed by the shell/sign-in brand marks and panel (and the print header in reports), and the short
name, footer text, support email and website show in the fingerprint line of that surface; while `show_in_emails` is
on the same fingerprint closes every outbound email (`client_branding_email_footer()` in the one mail worker). The
public read `GET /ui/public/client-branding` serves the fingerprint to the sign-in page only while it may show there.

## Trial period (demo/trial)

Settings only, no separate system: enabled, duration in days (1–365), start (enabling with no start date starts now),
demo data choice (none/sample/full, seeded at installation with the demo seed tool and recorded here), banner on/off,
banner text, banner audience (everyone/admins), warning window, and expiry behaviour (notify only / read only / block
sign-in). The derived status (disabled, not started, active, expiring, expired) with the end date and days left is read
from `GET /settings/client-setup/trial/status` and shown as a banner while the trial runs or has expired. Expiry is
enforced, not only stored (`client_trial_enforcement(user)`): `read_only` refuses writes (403 `trial_read_only`,
except sign-out, the own password change, step-up and presence) and `block_signin` refuses new sessions at the one
session door and existing sessions (403 `trial_expired`, except sign-out and the trial status read). A System Admin
is always exempt, so the trial can always be extended or switched off.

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


## System footer (migration 12230, contract 0.15.12230)

The standard footer always reads **© {current year} Sham**. Sham is the fixed identifier and the year is derived at
render/read time; neither is stored in settings and neither can be changed through Settings, the API, or the
`system.footer` value. Beside the notice are real links to **Terms**, **Privacy**, **Security**, **Support**,
**Documentation**, **System status**, **Cookie preferences**, and **Do not share my personal information**, plus a
**System version** link and page. The status page reads the existing general health word only, and Documentation
links to the existing in-system Guide. It shows on sign-in/legal pages, in Settings, and in reports/print, subject to its surface settings.

Every link opens a complete built-in Arabic/English page by default. The standard Terms reserve Sham rights and,
except under a written licence or where law expressly permits otherwise, prohibit copying, redistribution, reverse
engineering, circumvention, and removal or alteration of copyright/ownership notices. The other standard pages cover
authorised use, privacy and data processing, security and vulnerability reporting, support, documentation, general
system status without internal detail, essential cookies and browser choices, and not selling or sharing personal
information for cross-context behavioural advertising. The texts make no specific legal-compliance claim; the
responsible entity should review the final text before commercial reliance.

Settings > Client Setup > **System footer** controls the responsible entity (Arabic/English), contact email and https
address, jurisdiction, effective date (a real calendar date), the three surfaces, each link's visibility, an optional external https address,
and optional bilingual title/body. Empty title/body uses the standard text; empty address uses the built-in page.
Unsafe or non-https external addresses are refused in the API and database and ignored on read.

Doors: `GET /settings/client-setup/footer` (footer editors only, every link including hidden links), `PUT
/settings/client-setup/footer` (System Admin or an all-regions delegate of `settings` edit, reason, step-up,
If-Match, database validation, audit `system_footer_update`), and `GET /ui/public/system-footer` (public, rate
limited, visible links only). Setting key `system.footer`, guarded and declared once in the central settings
registry with global scope, owner door `admin_set_system_footer`, the footer screen, and sign-in/settings/reports
consumers. No new table, permission key, role, or parallel engine.
