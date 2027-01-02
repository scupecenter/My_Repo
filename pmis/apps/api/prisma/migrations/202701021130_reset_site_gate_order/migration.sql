-- 202701021130_reset_site_gate_order (Gemini ruling 2027-01-02: this is the
-- one official migration for the reset RESTRICT-children fix).
-- Mirror: db/sql/202701021130_reset_site_gate_order.sql (byte-identical).
-- The contract of the reset is docs/ops/data-reset.md.
--
-- WHY. REL-20 (999627) converted evidence foreign keys from the core masters
-- CASCADE -> RESTRICT. Two children of the reset still sat in the cascaded
-- list of data_reset_core (0152) although their keys no longer cascade:
-- site_gate_events (gate history of a site) and register_level_voters
-- (votes on a register record). Deleting sites therefore failed on
-- site_gate_events_site_id_fkey whenever gate history existed, and deleting
-- register records would fail the same way on kept-scope votes. Both tables
-- keep their 0152 classification (site_gate_events delete/sites,
-- register_level_voters mixed with its record); they move from the cascaded
-- list into the delete order immediately before their parents (sites,
-- register_records) and are reduced with the same keep predicate every
-- other table uses, so nothing outside the chosen scope is deleted: with
-- the sites part not chosen the gate events stay, and a kept record keeps
-- its voters.
--
-- The identity parts deactivate accounts, and since 8109 deactivating an
-- account ends its sessions, which writes one session-ending row per ended
-- session into security_log inside the reset transaction. The KEEP check
-- compared the global row count and rolled the whole reset back. The
-- security log is therefore counted by a strict mark, the way the audit
-- log already is, instead of a blanket KEEP exemption: a mark (max id)
-- before the deletes, the rows above the mark must be session-ending
-- events only, no row at or below the mark may be lost, and the final
-- growth must be exactly those side rows plus one row per session the
-- reset itself ends. The append-only trigger already refuses deleting or
-- altering a kept row; this only stops the reset refusing its own
-- evidence.
--
-- data_reset_core is an accumulating function (0346, 0370, 9613 and many
-- later migrations patch its stored text), so the stored text is patched
-- in place, idempotently, and every anchor raises when it is gone; a full
-- CREATE OR REPLACE from the 0152 body would silently drop every later
-- patch. No new table, no new permission, no grant change: the reset role
-- already holds DELETE on both tables by their 0152 classification.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('reset_site_gate_order_20270102' IN def) > 0 THEN RETURN; END IF;

  -- 1. The RESTRICT children leave the cascaded list and join the delete
  --    order immediately before their parents.
  a := '''register_level_actors'', ''register_level_voters'', ''team_scope_checks'',';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded voters anchor was not found'; END IF;
  def := replace(def, a, '''register_level_actors'', ''team_scope_checks'',');

  a := '''comment_reactions'', ''site_gate_events'',';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded gate-events anchor was not found'; END IF;
  def := replace(def, a, '''comment_reactions'',');

  -- 9613 placed its pmo tables immediately before register_records, so the
  -- voters go between pmo_ledger_entries and register_records; the older
  -- register_record_locks pair is the fallback anchor.
  IF position('''pmo_ledger_entries'', ''register_records'',' IN def) > 0 THEN
    def := replace(def, '''pmo_ledger_entries'', ''register_records'',',
      '''pmo_ledger_entries'', ''register_level_voters'', ''register_records'',');
  ELSIF position('''register_record_locks'', ''register_records'',' IN def) > 0 THEN
    def := replace(def, '''register_record_locks'', ''register_records'',',
      '''register_record_locks'', ''register_level_voters'', ''register_records'',');
  ELSE
    RAISE EXCEPTION 'data_reset_core: the register_records delete-order anchor was not found';
  END IF;

  a := '''import_batches'', ''sites'', ''clusters'',';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the sites delete-order anchor was not found'; END IF;
  def := replace(def, a, '''import_batches'', ''site_gate_events'', ''sites'', ''clusters'',');

  -- 2. The security log by strict mark, like the audit log: side rows the
  --    reset itself causes (deactivation ends sessions, 8109) are counted
  --    and restricted to session-ending events; kept rows may not be lost.
  a := 's_before bigint; s_after bigint;';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the security-count declaration anchor was not found'; END IF;
  def := replace(def, a, 's_before bigint; s_after bigint; s_mark bigint; n_sec_side bigint := 0;');

  a := 'SELECT coalesce(max(id), 0) INTO a_mark FROM public.audit_log;';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the audit-mark anchor was not found'; END IF;
  def := replace(def, a, a || E'\n  SELECT coalesce(max(id), 0) INTO s_mark FROM public.security_log; -- reset_site_gate_order_20270102');

  a := 'SELECT count(*) INTO n_side FROM public.audit_log a WHERE a.id > a_mark;';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the audit side-row anchor was not found'; END IF;
  def := replace(def, a, a
    || E'\n  -- What the system itself wrote to the security log meanwhile: ending the sessions of the accounts the identity parts deactivated (8109).'
    || E'\n  -- Anything else rolls the reset back, as with the audit log above.'
    || E'\n  SELECT string_agg(DISTINCT s.event, '', '') INTO bad FROM public.security_log s'
    || E'\n  WHERE s.id > s_mark AND s.event NOT IN (''session_ended'', ''session_revoked_by_admin'', ''signed_out'');'
    || E'\n  IF bad IS NOT NULL THEN RAISE EXCEPTION ''reset-project-data: unexpected security rows during the reset, nothing was reset: %'', bad; END IF;'
    || E'\n  SELECT count(*) INTO n_sec_side FROM public.security_log s WHERE s.id > s_mark;');

  a := 'IF NOT (''sites'' = ANY (scope)) THEN exempt := exempt || ARRAY[''workflow_steps'', ''site_gate_state'', ''site_gate_events'']; END IF;';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the exempt anchor was not found'; END IF;
  def := replace(def, a, 'exempt := exempt || ARRAY[''security_log''];' || E'\n  ' || a);

  a := 'IF bad IS NOT NULL THEN RAISE EXCEPTION ''reset-project-data: a KEEP table changed its row count, nothing was reset: %'', bad; END IF;';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the KEEP-check anchor was not found'; END IF;
  def := replace(def, a, a
    || E'\n  -- The security log is exempt from the global count above and checked by mark instead: no kept row lost, growth only by the side rows.'
    || E'\n  SELECT count(*) INTO total FROM public.security_log s WHERE s.id <= s_mark;'
    || E'\n  IF total <> (SELECT rows_before FROM pg_temp.reset_plan WHERE tbl = ''security_log'') THEN'
    || E'\n    RAISE EXCEPTION ''reset-project-data: a kept security log row was lost, nothing was reset'';'
    || E'\n  END IF;');

  a := '''system_rows'', n_side,';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the system-rows anchor was not found'; END IF;
  def := replace(def, a, '''system_rows'', n_side, ''security_system_rows'', n_sec_side,');

  a := 'IF s_after <> s_before + n_sess THEN'
    || E'\n    RAISE EXCEPTION ''reset-project-data: the security log should have grown by one session-end row per ended session (% -> %, % sessions)'', s_before, s_after, n_sess;';
  IF position(a IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the security-growth anchor was not found'; END IF;
  def := replace(def, a, 'IF s_after <> s_before + n_sess + n_sec_side THEN'
    || E'\n    RAISE EXCEPTION ''reset-project-data: the security log should have grown by one session-end row per ended session and the % side rows (% -> %, % sessions)'', n_sec_side, s_before, s_after, n_sess;');

  EXECUTE def;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_reset_site_gate_order_applied', 'workflow', NULL,
        jsonb_build_object('explicit_delete_before_parent', jsonb_build_array('site_gate_events', 'register_level_voters'),
                           'security_log', 'counted by strict mark: session-ending side rows of the deactivations plus one row per session the reset ends; no kept row lost'),
        'Data reset: RESTRICT children deleted explicitly before their parents, security log counted by strict mark (migration 202701021130).');
