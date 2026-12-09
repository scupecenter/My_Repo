-- LH-1 (R3-16): the record_links store at 100k rows, for the benchmark (record-links-perf.test.ts). Fictional data only; run as the
-- superuser on the linkperf database, outside the application. 1,000 register records, each with 100 declared link fields filled with the id of
-- another of them (record i links to records i+1 .. i+100, wrapping), so the sync trigger itself builds exactly 100,000 record_links rows. Record 0
-- ends with 100 links out and 100 links in; the test reads it.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, site_scoped, enabled, sort_order)
VALUES ('linkperf', 'Link perf', 'أداء الروابط', 'registers', false, true, 990)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, sort_order)
SELECT 'linkperf', 'lf_' || lpad(g::text, 2, '0'), 'linkperf', g FROM generate_series(1, 100) g
ON CONFLICT (register_key, field_code) DO NOTHING;

INSERT INTO register_records (entity_id, register_key, is_current, state, is_global, data)
SELECT ('00000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid, 'linkperf', true, 'approved', true, '{}'::jsonb
FROM generate_series(0, 999) g;

WITH n AS (
  SELECT r.entity_id, (row_number() OVER (ORDER BY r.entity_id))::int - 1 AS i
  FROM register_records r WHERE r.register_key = 'linkperf'
), d AS (
  SELECT n.entity_id,
         (SELECT jsonb_object_agg('lf_' || lpad(j::text, 2, '0'), '00000000-0000-4000-8000-' || lpad(to_hex((n.i + j) % 1000), 12, '0'))
          FROM generate_series(1, 100) j) AS data
  FROM n
)
UPDATE register_records r SET data = d.data FROM d WHERE r.entity_id = d.entity_id AND r.register_key = 'linkperf';

ANALYZE record_links;
ANALYZE register_records;
