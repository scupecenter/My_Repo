-- 9510: tighten legacy direct pmis_app EXECUTE grants on SECURITY DEFINER functions.
-- These 32 definer functions carried a direct pmis_app EXECUTE grant from legacy migrations;
-- sham_app reached them only through its membership in pmis_app. Grant sham_app directly and
-- revoke the pmis_app grant, so the sham_app-only convention holds with no access lost.

GRANT EXECUTE ON FUNCTION public.admin_delete_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_reason text) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.admin_delete_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_reason text) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.admin_record_marketplace_release(p_card_key text, p_version text, p_fingerprint text, p_compat_min text, p_compat_max text, p_changelog_en text, p_changelog_ar text, p_scan_status text, p_scan_result text, p_scanned_at timestamp with time zone, p_depends_on text[], p_conflicts text[], p_settings_snapshot jsonb, p_reason text) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.admin_record_marketplace_release(p_card_key text, p_version text, p_fingerprint text, p_compat_min text, p_compat_max text, p_changelog_en text, p_changelog_ar text, p_scan_status text, p_scan_result text, p_scanned_at timestamp with time zone, p_depends_on text[], p_conflicts text[], p_settings_snapshot jsonb, p_reason text) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.admin_save_marketplace_approvals(p_request_ttl_days integer, p_alerts boolean, p_retention_days integer, p_reason text, p_version integer) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.admin_save_marketplace_approvals(p_request_ttl_days integer, p_alerts boolean, p_retention_days integer, p_reason text, p_version integer) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.admin_save_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.admin_save_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.admin_set_advanced_ops(p_config jsonb, p_reason text, p_version integer) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.admin_set_advanced_ops(p_config jsonb, p_reason text, p_version integer) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.admin_set_marketplace_release_enabled(p_id uuid, p_enabled boolean, p_reason text, p_version integer) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.admin_set_marketplace_release_enabled(p_id uuid, p_enabled boolean, p_reason text, p_version integer) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.advanced_ops_settings_json() TO sham_app;
REVOKE EXECUTE ON FUNCTION public.advanced_ops_settings_json() FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.approval_quorum_evaluate(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.approval_quorum_evaluate(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.approval_quorum_policy_save(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.approval_quorum_policy_save(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.approval_quorum_vote(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.approval_quorum_vote(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.document_review_compare(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.document_review_compare(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.document_review_stamps_json(p_file uuid) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.document_review_stamps_json(p_file uuid) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.document_review_stamp(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.document_review_stamp(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.incident_capa_save(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.incident_capa_save(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.incident_investigation_close(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.incident_investigation_close(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.incident_investigation_save(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.incident_investigation_save(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.incident_safety_indicators_json(p_from date, p_to date) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.incident_safety_indicators_json(p_from date, p_to date) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.marketplace_approvals_json() TO sham_app;
REVOKE EXECUTE ON FUNCTION public.marketplace_approvals_json() FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.marketplace_release_compatible(p_release uuid) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.marketplace_release_compatible(p_release uuid) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.marketplace_releases_json(p_card_key text) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.marketplace_releases_json(p_card_key text) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.marketplace_request_apply(p_id uuid, p_version integer) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.marketplace_request_apply(p_id uuid, p_version integer) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.marketplace_request_decide(p_id uuid, p_approve boolean, p_reason text, p_version integer) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.marketplace_request_decide(p_id uuid, p_approve boolean, p_reason text, p_version integer) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.marketplace_requests_json(p_status text) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.marketplace_requests_json(p_status text) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.me_marketplace_request_withdraw(p_id uuid, p_reason text) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.me_marketplace_request_withdraw(p_id uuid, p_reason text) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.me_marketplace_request(p_card_key text, p_action text, p_note text, p_release uuid) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.me_marketplace_request(p_card_key text, p_action text, p_note text, p_release uuid) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.settings_resolve(p_key text, p_project text, p_user uuid, p_device text) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.settings_resolve(p_key text, p_project text, p_user uuid, p_device text) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.settings_scoped_list(p_scope text, p_project text, p_user uuid, p_device text) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.settings_scoped_list(p_scope text, p_project text, p_user uuid, p_device text) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.system_contract_version() TO sham_app;
REVOKE EXECUTE ON FUNCTION public.system_contract_version() FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.vendor_scorecard_generate(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.vendor_scorecard_generate(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.vendor_scorecards_json(p_party uuid, p_period date) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.vendor_scorecards_json(p_party uuid, p_period date) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.vendor_sla_assess(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.vendor_sla_assess(p_body jsonb) FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.vendor_sla_rule_save(p_body jsonb) TO sham_app;
REVOKE EXECUTE ON FUNCTION public.vendor_sla_rule_save(p_body jsonb) FROM pmis_app;
