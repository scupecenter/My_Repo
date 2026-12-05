# Required-link gate per state (LH-13)

Data: `register_links.required_states text[]`, default empty (migration 1109). Check: trigger `b_register_link_required` (BEFORE INSERT OR UPDATE OF state on `register_records`), skipped when seeding and when the state did not change. Catalogue: `register_link_catalogue()` returns `required_states`; `admin_register_link_catalogue_save()` accepts it (state codes, at most 8) and keeps the reason, ETag and audit rules. Web: gate switches in `RegisterLinksPanel`. Contract 0.15.1109. No permission or visibility logic.
