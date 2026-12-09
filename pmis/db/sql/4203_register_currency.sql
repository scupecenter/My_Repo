-- G-C4 companion notes (records review 2026-12-05; docs/plans/2026-12-05-register-currency.md). The currency rules keys
-- (invoices, 184:35; financial_advances, 075:71) were editable in Settings but never read - the finance API hardcoded 'LYD'
-- (finance-hub.service.ts, finance-controls.service.ts). The API now reads the key (code change in this PR); this migration
-- only records the wiring in the audit log and re-asserts the seeded defaults, leaving any admin-set value untouched.
-- Mirror: apps/api/prisma/migrations/4203_register_currency/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions SET rules = rules || '{"currency": "LYD"}'::jsonb, updated_at = now()
 WHERE register_key IN ('invoices', 'financial_advances') AND NOT rules ? 'currency';

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('register_currency_wired', 'settings', NULL, jsonb_build_object('registers', jsonb_build_array('invoices', 'financial_advances')),
        'G-C4: the finance API reads register_definitions.rules->>''currency''; seeded default LYD re-asserted where absent.');
