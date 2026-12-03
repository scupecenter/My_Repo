# Feature flags list (Settings review item 25)

Display only. No table, no new key, no permission, no role, no grant, no visibility change. Nothing is written by it.

## Agreed
Settings review item 25 (Settings deep review v2, 2026-12-02): "Feature flags list. Read-only list of flags and state; editable later." The list itself is read-only and needs no new key.

Follow-up (approved 2026-12-03): the switch from the list, for the `ui.features` sections only. It uses a new permission key `admin.feature_flags` (edit), given to no profile: only a System Admin holds it until a delegation names it. Settings rows stay read-only here; each is edited on the screen that owns it.

## Choices made where the agreed text was silent (open to correction)
- A flag is any row of `settings` whose value is a boolean, or an object with a boolean `enabled`, plus every section of `ui.features` that has a boolean `enabled`. The seed of `ui.features` is merged in (`ui_features_json()`), so a switch nobody saved yet still shows at its built-in value.
- Security switches (`security.*`) are listed too, read only, with a link to their Security screen. The Security screens themselves are unchanged.
- Only the key, the source, the area, the state and the last save time are returned. The rest of a value (days, role codes, limits) is never returned.
- Flags kept in code or in the environment are not listed: they are not in the settings table. Environment values are item 13 of the review and are not part of this item.
- Each row links to the Settings screen that owns it. A flag with no known screen shows its key and "No screen of its own".
- Names are EN and AR for the flags known today. A flag added later shows its key until a name is added.

## Built (no migration, contract tag `settings`)
- `GET /settings/feature-flags` -> {items: [{key, source, area, enabled, updated_at, editable}], total, on, off, version}, sorted by key, with an ETag of the ui.features version. System Admin or a delegate of `admin.settings` view (403 `action_forbidden` otherwise). `editable` is true for a `ui.features` section and false for a `settings` row.
- `PUT /settings/feature-flags/{key}` (If-Match): switches one `ui.features.<section>` flag. Body {enabled, reason}, closed. Needs `admin.feature_flags` edit (new key, no profile holds it). The write goes through the existing audited door `admin_set_ui_features` (reason, If-Match, closed schema, audit row `ui_features_update`), which also needs `admin.settings` edit for all regions, so the new key can only narrow access, never widen it. Only `enabled` changes; the rest of the section keeps its value. A `settings` row is refused (422 `not_editable`): it is edited on the screen that owns it. An unknown section is 404.
- Settings > Data > Feature flags (System administrators only): counts, search by name or key, filter All/On/Off, a table with state, last save and a link to the owning screen. EN and AR. Each editable row has a switch (System Admin, or a holder of both `admin.feature_flags` edit and `admin.settings` edit - the write's door needs both, so nobody sees a switch that would only fail): a dialog asks for the reason (mandatory) and sends If-Match; a stale version shows the server's error and the refreshed list carries the new version for the next try.

## Not changed
Every screen that owns a flag, the settings table and its guards, security screens, roles, the permission grid and Matrix rows. No profile gains `admin.feature_flags`; the Matrix and the delegation screen list it like every other key.
