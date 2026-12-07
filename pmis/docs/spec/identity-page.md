# Settings > Security > Identity (GAP2-05, migration 8910, contract 0.15.8910)

One page for every way people sign in or are provisioned. Panels:

| Panel | Source | Who changes it |
| --- | --- | --- |
| Microsoft 365 / Entra ID preset | `GET/PUT /settings/m365-sso` (new) | System Admin, reason, step-up, If-Match |
| OpenID Connect | `GET/PUT /settings/sso` (existing, `SsoSettings`) | System Admin |
| SAML service provider and IdPs | `/settings/integrations/saml` (existing) | `admin.settings` edit |
| SCIM | `/settings/integrations/external/scim` (existing) | `admin.settings` edit |

## The m365 door (migration 8910)
- `m365_sso_state()`: read. System Admin or `admin.settings` view or edit. Returns `config`, `version` (settings_etag), `updated_at`, `can_edit`.
- `admin_set_m365_sso(jsonb, text, integer)`: change. System Admin only. Reason of 3+ characters, `If-Match` version, validation (a tenant is needed while on; a carrier can be chosen only while on), a change that equals the current value is 409, audited `m365_sso_update`.
- Both: owner `pmis_definer`, `REVOKE ALL FROM PUBLIC`, `EXECUTE` to `pmis_definer` and `pmis_app`. No permission key, no table grant, no role change. The seed value of `security.m365_sso` (off, from 8109) is not changed.
- The preset records the choice only. It does not switch a sign-in carrier on by itself; each carrier keeps its own panel and guards. Local sign-in stays the fallback.

## UI
Route `/admin/settings/security/identity` (admin only), file `pages/settings/SignInIdentity.tsx`, hooks `api/identity.ts`, i18n `identityPage.*` (EN and AR), mock handlers `mocks/handlers.identity.ts`. Panels stack to one column on a phone.
The existing branding page `Settings > Screens > Identity` is unchanged.

## Data reset
No new table. The setting row lives in `app_settings` (already covered).

## Guard
Before-insert, update and delete triggers `b_settings_m365_sso*` (function `settings_guarded_keys`, as 8066 does for `wiki.pages`) refuse any writer outside the door path. Only `admin_set_m365_sso` (owner `pmis_definer`) changes the row.
