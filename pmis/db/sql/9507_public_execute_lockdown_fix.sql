-- 9507_public_execute_lockdown_fix: live-DB verification of 9498 found two follow-ons.
-- 1. Nested EXECUTE checks inside a SECURITY DEFINER door run as the DOOR'S OWNER. 9498 granted the app_* helpers to
--    sham_app only, so sham_definer-owned doors that call sham_identity_owner-owned helpers (and the 122 RLS policies on
--    postgres-owned tables that evaluate app_actor / app_actor_is_system_admin / app_can as the querying role) lost their
--    helper access. Grant EXECUTE on the 15 context helpers and the 9 restricted business doors that have definer callers
--    to sham_definer; on the 3 helpers the reset flow reaches (directly or through policies) to sham_reset_owner; and on
--    data_reset_deleting to sham_identity_owner (idm_data_reset_identity calls it), and to sham_reset_owner: six
--    SECURITY INVOKER row guards (doc_files_guard, snag_photos_guard, dash_owner_rows_frozen, wf_backstop,
--    people_staff_no_delete, approval_quorum_votes_immutable) evaluate public.data_reset_deleting() when the deleting
--    session is the reset owner (the guards short-circuit on TG_OP='DELETE' AND current_user='sham_reset_owner'; only
--    the reset path reaches the probe). 9498 revoked the PUBLIC grant 0146 relied on, so the reset owner needs the
--    explicit grant on databases where it does not own the probe. The probe only answers true inside a running reset;
--    the reset doors (data_reset_core and its helpers) stay closed to every other role.
-- 2. The 26 functions re-owned from the migration superuser to sham_definer now read and write their tables as
--    sham_definer, whose table rights are narrower than the superuser's. Grant exactly the table privileges their bodies
--    use (verbs read from the function texts, privilege matrix checked against the live database).
-- The same live pass found sham_definer also needs EXECUTE on idm_audit (dashboard_share_* call it) and on the
-- register/stage lock helpers the row guards evaluate during door writes (register_is_locked, register_of_entity,
-- stage_in_use), and sham_identity_owner needs role_in_use for the roles guard; all EXECUTE only.
-- Idempotent. No table, RLS, role or permission-key change. Mirror: db/sql/9507_public_execute_lockdown_fix.sql
-- (identical to this file). The same lines live in app_grants.sql behind the 9498 block.

GRANT EXECUTE ON FUNCTION public.app_actor() TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor_delegation_end(p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor_is_admin(p_module text, p_action "PermissionAction", p_regions integer[]) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor_is_system_admin() TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor_region_filter(p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_assert_self_or_admin(p_user uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_can(p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_delegation_covers(p_user uuid, p_module text, p_action "PermissionAction", p_regions integer[]) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_has_permission(p_user uuid, p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_resolve_field_access(p_user uuid, p_field uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_resolve_permissions(p_user uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_user_delegations(p_user uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_user_is_system_admin(p_user uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.deleg_covers(p_id uuid, p_module text, p_action "PermissionAction") TO sham_definer;
GRANT EXECUTE ON FUNCTION public.deleg_effective(p_id uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.hgd_marked(p_kind text, p_key text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.list_value_in_use(p_catalogue text, p_code text, p_id uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.party_type_map_json() TO sham_definer;
GRANT EXECUTE ON FUNCTION public.region_references(p_region integer) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.reminder_recipients_checked(p_register text, p_region integer, p_creator uuid, p_rule text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.tpl_master_register_columns(p_key text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.wf_is_published(p_wf uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.wf_milestone_auto_date(p_task uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.workflow_has_sites(p_wf uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.app_actor() TO sham_reset_owner;
GRANT EXECUTE ON FUNCTION public.app_actor_is_system_admin() TO sham_reset_owner;
GRANT EXECUTE ON FUNCTION public.app_can(p_module text, p_action "PermissionAction") TO sham_reset_owner;
GRANT EXECUTE ON FUNCTION public.data_reset_deleting() TO sham_identity_owner;
GRANT EXECUTE ON FUNCTION public.data_reset_deleting() TO sham_reset_owner;
GRANT EXECUTE ON FUNCTION public.idm_audit(p_action text, p_entity text, p_id text, p_before jsonb, p_after jsonb, p_reason text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.register_is_locked(p_key text) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.register_of_entity(p_entity uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.stage_in_use(p_stage uuid) TO sham_definer;
GRANT EXECUTE ON FUNCTION public.role_in_use(p_role uuid) TO sham_identity_owner;

GRANT INSERT, SELECT, UPDATE ON public.dashboard_share_links TO sham_definer;
GRANT INSERT ON public.document_grid_views TO sham_definer;
GRANT DELETE, INSERT, UPDATE ON public.document_site_overrides TO sham_definer;
GRANT DELETE ON public.document_slots TO sham_definer;
GRANT DELETE ON public.document_type_versions TO sham_definer;
GRANT DELETE ON public.document_types TO sham_definer;
GRANT DELETE ON public.list_values TO sham_definer;
GRANT INSERT, UPDATE ON public.regions TO sham_definer;
-- conscious, read-only: region_references counts the roles of a region; SELECT only, no write rights on the identity table.
GRANT SELECT ON public.role_default_regions TO sham_definer;
GRANT INSERT ON public.status_transitions TO sham_definer;
