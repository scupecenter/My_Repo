-- 8612_grid_sync (FT2-12): grid sync (مزامنة الشبكة), the state of a site's synchronisation with the public power grid, kept in the existing GECOL power register.
-- Mirror: apps/api/prisma/migrations/8612_grid_sync/migration.sql (kept identical).
--
--   1. List GridSyncStatus (Settings > Dropdown lists): not connected, waiting for the grid operator, synchronised, intermittent, off grid.
--   2. Six optional fields in a new GECOL section Grid sync: status, first sync date, last check date, supply type (list GridSupplyKind), contracted load (kVA)
--      and an outage count for the month. They sit beside the meter and power-on dates the register already holds (power_on_date), so one record shows the whole path.
--   3. Values live in the register record like every register field: Matrix, approval levels, template, data reset and the expiry radar of the register are unchanged.
-- No new table, grant, permission key or endpoint.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('GridSyncStatus', 'Grid sync status', 'حالة مزامنة الشبكة', false, 'pending', false, 'Whether a site is synchronised with the public power grid (FT2-12).'),
  ('GridSupplyKind', 'Grid supply type', 'نوع التغذية من الشبكة', false, 'pending', false, 'Phase and voltage class of the grid supply to a site (FT2-12).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('GridSyncStatus', 'NotConnected', 'Not connected',            'غير متصل',                 10),
  ('GridSyncStatus', 'Waiting',      'Waiting for grid operator', 'بانتظار مشغل الشبكة',      20),
  ('GridSyncStatus', 'Synced',       'Synchronised',             'متزامن',                   30),
  ('GridSyncStatus', 'Intermittent', 'Intermittent supply',      'تغذية متقطعة',             40),
  ('GridSyncStatus', 'OffGrid',      'Off grid',                 'خارج الشبكة',              50),
  ('GridSupplyKind', 'SinglePhase',  'Single phase',             'طور واحد',                 10),
  ('GridSupplyKind', 'ThreePhaseLV', 'Three phase, low voltage', 'ثلاثة أطوار، جهد منخفض',    20),
  ('GridSupplyKind', 'MediumVoltage','Medium voltage',           'جهد متوسط',                30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('gecol', 'grid_sync_status', 'Grid Sync Status',        'حالة مزامنة الشبكة',      'list_code', false, true,  false, NULL, true,  'Grid sync', 140, 'GridSyncStatus'),
  ('gecol', 'grid_sync_date',   'First Grid Sync Date',    'تاريخ أول مزامنة للشبكة', 'date',      false, true,  false, NULL, false, 'Grid sync', 150, NULL),
  ('gecol', 'grid_checked_date','Last Grid Check Date',    'تاريخ آخر فحص للشبكة',    'date',      false, true,  false, NULL, false, 'Grid sync', 160, NULL),
  ('gecol', 'grid_supply_kind', 'Supply Type',             'نوع التغذية',             'list_code', false, false, false, NULL, false, 'Grid sync', 170, 'GridSupplyKind'),
  ('gecol', 'grid_load_kva',    'Contracted Load (kVA)',   'الحمل المتعاقد عليه (kVA)', 'number',    false, false, false, NULL, false, 'Grid sync', 180, NULL),
  ('gecol', 'grid_outages',     'Outages This Month',      'عدد الانقطاعات هذا الشهر', 'number',    false, true,  false, NULL, false, 'Grid sync', 190, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT 'gecol', 'Grid sync', 'مزامنة الشبكة', 45
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = 'gecol' AND s.name_en = 'Grid sync');
