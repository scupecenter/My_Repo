# Feature flags list (Settings review item 25)

Display only. No table, no new key, no permission, no role, no grant, no visibility change. Nothing is written by it.

## Agreed
Settings review item 25 (Settings deep review v2, 2026-12-02): "Feature flags list. Read-only list of flags and state; editable later." The build list of that review was approved by Ahmed (relayed by main, 2 Dec 00:31; the item is read-only so it needs no new key). Editing a flag later would need a new key and is not built.

## Choices made where the agreed text was silent (open to correction)
- A flag is any row of `settings` whose value is a boolean, or an object with a boolean `enabled`, plus every section of `ui.features` that has a boolean `enabled`. The seed of `ui.features` is merged in (`ui_features_json()`), so a switch nobody saved yet still shows at its built-in value.
- Security switches (`security.*`) are listed too, read only, with a link to their Security screen. The Security screens themselves are unchanged.
- Only the key, the source, the area, the state and the last save time are returned. The rest of a value (days, role codes, limits) is never returned.
- Flags kept in code or in the environment are not listed: they are not in the settings table. Environment values are item 13 of the review and are not part of this item.
- Each row links to the Settings screen that owns it. A flag with no known screen shows its key and "No screen of its own".
- Names are EN and AR for the flags known today. A flag added later shows its key until a name is added.

## Built (no migration, contract tag `settings`)
- `GET /settings/feature-flags` -> {items: [{key, source, area, enabled, updated_at}], total, on, off}, sorted by key. System Admin or a delegate of `admin.settings` view (403 `action_forbidden` otherwise).
- Settings > Data > Feature flags (System administrators only): counts, search by name or key, filter All/On/Off, a table with state, last save and a link to the owning screen. EN and AR.

## Not changed
Every screen that owns a flag, the settings table and its guards, security screens, roles, permissions, Matrix rows.
