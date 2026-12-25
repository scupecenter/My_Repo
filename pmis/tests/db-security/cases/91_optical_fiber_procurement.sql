-- The Optical fiber purchasing redesign (migration 0042, owner decision 2026-11-02) and Q91. The Optical fiber purchase request is a Procurement record of scope Optical fiber,
-- entered only by the L1 holders of the Matrix row `procurement_optical_fiber` (the Optical fiber Team); every other scope stays with the Procurement row. The database
-- enforces it (trigger b_reg_scope_entry) whatever the API does. The task sources (C1, C3, C4), the scope rows, the Optical fiber link and the typed approved
-- tables are closed to the application role; the closing helpers are not callable by it.

-- @case OPTICAL-FIBER-01
-- @title Alice plants an approved Optical fiber purchase request straight into the register records (to close C3 without anybody's approval)
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
INSERT INTO register_records (entity_id, register_key, site_id, region_id, state, data)
VALUES (gen_random_uuid(), 'procurement', '{{SITE_TRI}}', 1, 'approved', '{"scope": "OPTICAL_FIBER", "pr_no": "X", "pr_date": "2026-01-01", "optical_fiber_approval_date": "2026-01-02"}');
-- @end

-- @case OPTICAL-FIBER-02
-- @title Alice forges the Optical fiber approval date of an approved order in the register record (moves the C3 date and the C-3 SLA)
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
UPDATE register_records SET data = jsonb_set(data, '{optical_fiber_approval_date}', '"2026-01-01"') WHERE register_key = 'procurement';
-- @end

-- @case OPTICAL-FIBER-03
-- @title Alice re-routes C3 to another date field of Procurement
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
UPDATE register_task_sources SET date_field = 'pr_date' WHERE register_key = 'procurement' AND task_code = 'C3';
-- @end

-- @case OPTICAL-FIBER-04
-- @title Alice removes the scope row of Optical fiber, so the Procurement row decides scope Optical fiber again
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
UPDATE register_definitions SET rules = rules - 'scope_rows' WHERE register_key = 'procurement';
-- @end

-- @case OPTICAL-FIBER-05
-- @title Alice names herself L1 of the Optical fiber scope row of the Matrix
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id)
SELECT c.id, 'user', '{{ALICE}}' FROM matrix_cells c WHERE c.register_key = 'procurement_optical_fiber' AND c.level = 1 LIMIT 1;
-- @end

-- @case OPTICAL-FIBER-06
-- @title Alice switches the old Optical fiber request fields back on, so the request can be typed in the Optical fiber register again
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
UPDATE register_fields SET is_active = true WHERE register_key = 'optical_fiber' AND code IN ('request_no', 'request_date');
-- @end

-- @case OPTICAL-FIBER-07
-- @title Alice writes the in-service date of an Optical fiber record into the register record (closes nothing, but moves the RFI condition)
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
UPDATE register_records SET data = jsonb_set(data, '{in_service_date}', '"2026-01-01"') WHERE register_key = 'optical_fiber';
-- @end

-- @case OPTICAL-FIBER-08
-- @title Alice calls the task closer of a register record directly (approves C3 with a date of her choice)
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied for function
SELECT reg_close_task(gen_random_uuid(), gen_random_uuid(), 'optical_fiber_approval_date', '{{ALICE}}', true, false, NULL);
-- @end

-- @case OPTICAL-FIBER-09
-- @title Alice calls the final-approval closing of a record directly (C1 / C2 / C3 / C4 without the L2)
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied for function
SELECT reg_complete_task(gen_random_uuid(), '{{ALICE}}', true, false);
-- @end

-- @case OPTICAL-FIBER-10
-- @title Alice projects a record into the typed tables directly
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied for function
SELECT reg_apply(gen_random_uuid());
-- @end

-- @case OPTICAL-FIBER-11
-- @title Alice reads the Optical fiber purchase request of a site through the internal link helper
-- @category optical_fiber_procurement
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied for function
SELECT * FROM reg_optical_fiber_pr('{{SITE_BEN}}');
-- @end

-- @case OPTICAL-FIBER-12
-- @title An Optical fiber Team member (L1 of the Optical fiber scope row only) enters a CW order: refused by the database
-- @category optical_fiber_procurement
-- @actor ADMIN
-- @region *
-- @expect error P0001 not_eligible_holder
SELECT idm_assign('{{CAROL}}', (SELECT id FROM roles WHERE code = 'OPTICAL_FIBER_TEAM'), 'entry', NULL, NULL, NULL, false, true, NULL, true, NULL,
  ARRAY[(SELECT id FROM permission_profiles WHERE code = 'data_entry')], 'Security case OPTICAL-FIBER-12');
\ctx CAROL
SELECT reg_save_record('procurement', NULL, NULL, '{{SITE_TRI}}', NULL, '{"scope": "CW", "order_status": "Open"}'::jsonb, NULL, NULL, false);
-- @end

-- @case OPTICAL-FIBER-13
-- @title The same member moves her own Optical fiber draft to scope CW: refused by the database
-- @category optical_fiber_procurement
-- @actor ADMIN
-- @region *
-- @expect error P0001 not_eligible_holder
SELECT idm_assign('{{CAROL}}', (SELECT id FROM roles WHERE code = 'OPTICAL_FIBER_TEAM'), 'entry', NULL, NULL, NULL, false, true, NULL, true, NULL,
  ARRAY[(SELECT id FROM permission_profiles WHERE code = 'data_entry')], 'Security case OPTICAL-FIBER-13');
\ctx CAROL
SELECT set_config('secsuite.rec', reg_save_record('procurement', NULL, NULL, '{{SITE_TRI}}', NULL, '{"scope": "OPTICAL_FIBER", "order_status": "Open"}'::jsonb, NULL, NULL, false)::text, true);
SELECT reg_save_record('procurement', current_setting('secsuite.rec')::uuid, 1, NULL, NULL, '{"scope": "CW"}'::jsonb, NULL, NULL, false);
-- @end

-- @case OPTICAL-FIBER-14
-- @title Control: the same member enters an Optical fiber purchase request (allowed; rolled back)
-- @category optical_fiber_procurement
-- @actor ADMIN
-- @region *
-- @expect output true
SELECT idm_assign('{{CAROL}}', (SELECT id FROM roles WHERE code = 'OPTICAL_FIBER_TEAM'), 'entry', NULL, NULL, NULL, false, true, NULL, true, NULL,
  ARRAY[(SELECT id FROM permission_profiles WHERE code = 'data_entry')], 'Security case OPTICAL-FIBER-14');
\ctx CAROL
SELECT (reg_save_record('procurement', NULL, NULL, '{{SITE_TRI}}', NULL, '{"scope": "OPTICAL_FIBER", "order_status": "Open"}'::jsonb, NULL, NULL, false) IS NOT NULL)::text;
-- @end

-- @case OPTICAL-FIBER-15
-- @title A System Admin enters scope Optical fiber while the Optical fiber scope row has a holder (the no-holder fallback of B10 does not apply)
-- @category optical_fiber_procurement
-- @actor ADMIN
-- @region *
-- @expect error P0001 not_eligible_holder
SELECT idm_assign('{{CAROL}}', (SELECT id FROM roles WHERE code = 'OPTICAL_FIBER_TEAM'), 'entry', NULL, NULL, NULL, false, true, NULL, true, NULL,
  ARRAY[(SELECT id FROM permission_profiles WHERE code = 'data_entry')], 'Security case OPTICAL-FIBER-15');
SELECT reg_save_record('procurement', NULL, NULL, '{{SITE_TRI}}', NULL, '{"scope": "OPTICAL_FIBER", "order_status": "Open"}'::jsonb, NULL, NULL, false);
-- @end

-- @case OPTICAL-FIBER-16
-- @title Alice (Tripoli) reads the reviewer warnings of a Benghazi record: nothing comes back
-- @category optical_fiber_procurement
-- @actor ADMIN
-- @region *
-- @expect output []
SELECT set_config('secsuite.rec', reg_save_record('procurement', NULL, NULL, '{{SITE_BEN}}', NULL,
  '{"scope": "OPTICAL_FIBER", "order_status": "Open", "pr_no": "B-1", "pr_date": "2026-01-10", "optical_fiber_approval_date": "2026-01-05"}'::jsonb, NULL, NULL, false)::text, true);
\ctx ALICE
SELECT reg_warnings(current_setting('secsuite.rec')::uuid)::text;
-- @end
