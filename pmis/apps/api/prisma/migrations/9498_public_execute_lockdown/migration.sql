-- 9498_public_execute_lockdown: end the reliance on the PostgreSQL default EXECUTE-to-PUBLIC for SECURITY DEFINER
-- functions. The app rode on the default; app_grants.sql never granted EXECUTE. For every SECURITY DEFINER function whose
-- effective ACL let PUBLIC run it (default ACL, or an explicit PUBLIC grant), this migration first grants EXECUTE to the
-- application role the function legitimately serves, then revokes PUBLIC - grants before revokes inside one transaction,
-- so the app never loses access.
--   - 45 functions (context helpers, business doors, the four st_* maintenance functions and the two media_notify_* doors
--     that lacked any explicit grant): GRANT EXECUTE TO sham_app, then REVOKE FROM PUBLIC. sham_app only, after the
--     precedent of the class-c doors fixed inline on main; pmis_app is NOLOGIN and sham_app already inherits its rights
--     through the 8853 membership, never the reverse.
--   - 6 functions keep exactly their existing grantees and only lose PUBLIC: admin_wf_task_estimate and
--     dashboard_share_create/resolve/revoke (already sham_app), media_notify_tick (already sham_app), data_reset_deleting
--     (stays sham_reset_owner-only; the reset machinery is not handed to the app role).
-- The same pass re-owns the 26 SECURITY DEFINER functions still owned by the migration superuser to sham_definer, so no
-- door runs with superuser rights (reg_issue_no and imp_link_errors keep their owner per the security review).
-- Idempotent: GRANT, REVOKE and ALTER OWNER are no-ops when the target state is already reached. No table, RLS, role or
-- permission-key change. Mirror: db/sql/9498_public_execute_lockdown.sql (identical to this file).
-- The same GRANT/REVOKE lines live in app_grants.sql, so a later migration that drops and recreates one of these
-- functions cannot silently restore the PUBLIC default on a deployment.

GRANT EXECUTE ON FUNCTION public.admin_delete_list_value(p_catalogue text, p_id uuid, p_reason text, p_version integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_save_party_type_map(p_map jsonb, p_reason text, p_version integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposal_create(p_register text, p_rows jsonb, p_reason text, p_source text, p_template_version integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposal_decide(p_id uuid, p_action text, p_note text, p_version integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposal_get(p_id uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposal_revert(p_id uuid, p_reason text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.admin_structure_proposals_json(p_register text, p_status text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor() TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor_delegation_end(p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor_is_admin(p_module text, p_action "PermissionAction", p_regions integer[]) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor_is_system_admin() TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_actor_region_filter(p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_assert_self_or_admin(p_user uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_can(p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_delegation_covers(p_user uuid, p_module text, p_action "PermissionAction", p_regions integer[]) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_has_permission(p_user uuid, p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_resolve_field_access(p_user uuid, p_field uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_resolve_permissions(p_user uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_user_delegations(p_user uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.deleg_covers(p_id uuid, p_module text, p_action "PermissionAction") TO sham_app;
GRANT EXECUTE ON FUNCTION public.deleg_effective(p_id uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.deliverables_rules() TO sham_app;
GRANT EXECUTE ON FUNCTION public.field_set_bump() TO sham_app;
GRANT EXECUTE ON FUNCTION public.hgd_marked(p_kind text, p_key text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.list_regions_sync() TO sham_app;
GRANT EXECUTE ON FUNCTION public.list_value_in_use(p_catalogue text, p_code text, p_id uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.party_type_map_json() TO sham_app;
GRANT EXECUTE ON FUNCTION public.region_references(p_region integer) TO sham_app;
GRANT EXECUTE ON FUNCTION public.register_is_locked(p_key text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.register_of_entity(p_entity uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.reminder_recipients_checked(p_register text, p_region integer, p_creator uuid, p_rule text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.role_in_use(p_role uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.st_backfill_audit(p_before timestamp with time zone) TO sham_app;
GRANT EXECUTE ON FUNCTION public.st_backfill_steps(p_before timestamp with time zone) TO sham_app;
GRANT EXECUTE ON FUNCTION public.st_record_step_record() TO sham_app;
GRANT EXECUTE ON FUNCTION public.st_task_step_record() TO sham_app;
GRANT EXECUTE ON FUNCTION public.stage_in_use(p_stage uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.tpl_master_register_columns(p_key text) TO sham_app;
GRANT EXECUTE ON FUNCTION public.wf_is_published(p_wf uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.wf_milestone_auto_date(p_task uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.wf_weight_publish_guard() TO sham_app;
GRANT EXECUTE ON FUNCTION public.workflow_has_sites(p_wf uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.app_user_is_system_admin(p_user uuid) TO sham_app;
GRANT EXECUTE ON FUNCTION public.media_notify_export_ready() TO sham_app;
GRANT EXECUTE ON FUNCTION public.media_notify_new_photo() TO sham_app;

REVOKE EXECUTE ON FUNCTION public.admin_delete_list_value(p_catalogue text, p_id uuid, p_reason text, p_version integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_save_party_type_map(p_map jsonb, p_reason text, p_version integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposal_create(p_register text, p_rows jsonb, p_reason text, p_source text, p_template_version integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposal_decide(p_id uuid, p_action text, p_note text, p_version integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposal_get(p_id uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposal_revert(p_id uuid, p_reason text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_structure_proposals_json(p_register text, p_status text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor_delegation_end(p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor_is_admin(p_module text, p_action "PermissionAction", p_regions integer[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor_is_system_admin() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_actor_region_filter(p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_assert_self_or_admin(p_user uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_can(p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_delegation_covers(p_user uuid, p_module text, p_action "PermissionAction", p_regions integer[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_has_permission(p_user uuid, p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_resolve_field_access(p_user uuid, p_field uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_resolve_permissions(p_user uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_user_delegations(p_user uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deleg_covers(p_id uuid, p_module text, p_action "PermissionAction") FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deleg_effective(p_id uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.deliverables_rules() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.field_set_bump() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.hgd_marked(p_kind text, p_key text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.list_regions_sync() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.list_value_in_use(p_catalogue text, p_code text, p_id uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.party_type_map_json() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.region_references(p_region integer) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.register_is_locked(p_key text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.register_of_entity(p_entity uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.reminder_recipients_checked(p_register text, p_region integer, p_creator uuid, p_rule text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.role_in_use(p_role uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.st_backfill_audit(p_before timestamp with time zone) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.st_backfill_steps(p_before timestamp with time zone) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.st_record_step_record() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.st_task_step_record() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.stage_in_use(p_stage uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.tpl_master_register_columns(p_key text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.wf_is_published(p_wf uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.wf_milestone_auto_date(p_task uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.wf_weight_publish_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.workflow_has_sites(p_wf uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.app_user_is_system_admin(p_user uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.media_notify_export_ready() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.media_notify_new_photo() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.media_notify_tick() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.data_reset_deleting() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.admin_wf_task_estimate(p_version integer, p_etag integer, p_task text, p_est_man_days numeric, p_planned_duration_days integer, p_reason text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.dashboard_share_create(p jsonb, p_reason text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.dashboard_share_resolve(p_token text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.dashboard_share_revoke(p_id uuid, p_reason text) FROM PUBLIC;

ALTER FUNCTION public.admin_delete_list_value(p_catalogue text, p_id uuid, p_reason text, p_version integer) OWNER TO sham_definer;
ALTER FUNCTION public.admin_save_party_type_map(p_map jsonb, p_reason text, p_version integer) OWNER TO sham_definer;
ALTER FUNCTION public.admin_wf_task_estimate(p_version integer, p_etag integer, p_task text, p_est_man_days numeric, p_planned_duration_days integer, p_reason text) OWNER TO sham_definer;
ALTER FUNCTION public.dashboard_share_create(p jsonb, p_reason text) OWNER TO sham_definer;
ALTER FUNCTION public.dashboard_share_resolve(p_token text) OWNER TO sham_definer;
ALTER FUNCTION public.dashboard_share_revoke(p_id uuid, p_reason text) OWNER TO sham_definer;
ALTER FUNCTION public.deliverables_rules() OWNER TO sham_definer;
ALTER FUNCTION public.list_regions_sync() OWNER TO sham_definer;
ALTER FUNCTION public.list_value_in_use(p_catalogue text, p_code text, p_id uuid) OWNER TO sham_definer;
ALTER FUNCTION public.media_notify_export_ready() OWNER TO sham_definer;
ALTER FUNCTION public.media_notify_new_photo() OWNER TO sham_definer;
ALTER FUNCTION public.media_notify_tick() OWNER TO sham_definer;
ALTER FUNCTION public.party_type_map_json() OWNER TO sham_definer;
ALTER FUNCTION public.region_references(p_region integer) OWNER TO sham_definer;
ALTER FUNCTION public.st_backfill_audit(p_before timestamp with time zone) OWNER TO sham_definer;
ALTER FUNCTION public.st_backfill_steps(p_before timestamp with time zone) OWNER TO sham_definer;
ALTER FUNCTION public.st_record_step_record() OWNER TO sham_definer;
ALTER FUNCTION public.st_task_step_record() OWNER TO sham_definer;
ALTER FUNCTION public.wf_milestone_auto_date(p_task uuid) OWNER TO sham_definer;
ALTER FUNCTION public.admin_delete_document_type(p_id uuid, p_reason text) OWNER TO sham_definer;
ALTER FUNCTION public.dashboard_share_list() OWNER TO sham_definer;
ALTER FUNCTION public.docs_file_move(p_file uuid, p_target uuid, p_reason text) OWNER TO sham_definer;
ALTER FUNCTION public.docs_grid_view_save(p_columns text[]) OWNER TO sham_definer;
ALTER FUNCTION public.docs_require_site_edit(p_site uuid) OWNER TO sham_definer;
ALTER FUNCTION public.docs_site_override_revert(p_id uuid, p_reason text) OWNER TO sham_definer;
ALTER FUNCTION public.docs_site_override_set(p_site uuid, p_doc text, p_reason text) OWNER TO sham_definer;
