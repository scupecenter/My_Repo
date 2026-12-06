# Site Access Register register (migration 8101)

Governed register `site_access` (EN/AR labels), two approval levels, site-scoped, several records per site. Template `TPL-SITE-ACCESS`.

- Lists are editable in Settings > Dropdown lists; declared links are in Settings > Register links (enforcement off until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded and no permission is widened. Audit, region scope and approval come from the register engine; the generic registers API and OpenAPI surface cover this register, so no new endpoint is added.
- Expiry/SLA alerting: the expiry radar is seeded on `valid_to` with lead days [30, 14, 7, 1] (editable in settings).
- External activation is off by default: no external channel, webhook or notification destination is created by this migration.
- Data reset: one part (`site_access`) in `data_reset_parts()`.

- Lock codes: never plaintext and never in register data. Only ciphertext belongs in `site_access_secrets` (RLS enabled, no app-role policy, blanket grant revoked in `db/sql/app_grants.sql`); the register holds only `lock_code_ref`. The ciphertext path is `PUT /registers/site_access/records/{id}/lock-code` and `POST /registers/site_access/records/{id}/lock-code/reveal` (record drawer panel): ciphertext only as `v<key_version>:<base64>`, register grant (edit to write, view to read) and region scope decided by the SECURITY DEFINER doors, step-up and a reason required, audit rows carry the record reference and key version only. Setting `site_access.lock_codes` gates both doors and is off by default; it is edited in Settings > Security > Locks (`GET`/`PUT /settings/site-access-lock-codes`, admin.settings, reason, If-Match, audit).
