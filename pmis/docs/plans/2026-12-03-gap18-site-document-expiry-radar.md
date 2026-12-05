# Plan: gap 18 site document expiry radar

1. Migration 4133 and mirror: recipient function; patch `expiry_radar_notify`, `expiry_radar_json`, `admin_set_expiry_radar` in place (idempotent, fails loudly if text differs); disabled entry.
2. openapi Versions 0.15.4133.
3. Source-text test checks the anchors against the 1450 text.
4. Docs, Arabic fragment, relations-map row.
5. Rollout: EXECUTE to pmis_definer only; entry disabled.
