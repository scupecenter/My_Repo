-- 99991: leading indexes for the 42 foreign-key columns that had none
-- (SKILLS-FIX-20261218-08), plus the 3 columns schema.prisma declared
-- but no migration created (SKILLS-FIX-20261218-07, found by the new
-- check-schema-drift gate). Additive and idempotent; index builds run
-- inside the migration transaction like every other migration here,
-- with the installer's bounded lock wait.

CREATE INDEX IF NOT EXISTS project_members_created_by_idx ON public.project_members (created_by);
CREATE INDEX IF NOT EXISTS roles_default_profile_id_idx ON public.roles (default_profile_id);
CREATE INDEX IF NOT EXISTS role_default_regions_region_id_idx ON public.role_default_regions (region_id);
CREATE INDEX IF NOT EXISTS users_deleted_by_idx ON public.users (deleted_by);
CREATE INDEX IF NOT EXISTS local_credentials_set_by_idx ON public.local_credentials (set_by);
CREATE INDEX IF NOT EXISTS user_sessions_revoked_by_idx ON public.user_sessions (revoked_by);
CREATE INDEX IF NOT EXISTS user_totp_set_by_idx ON public.user_totp (set_by);
CREATE INDEX IF NOT EXISTS user_role_assignments_assigned_by_idx ON public.user_role_assignments (assigned_by);
CREATE INDEX IF NOT EXISTS delegations_from_user_id_idx ON public.delegations (from_user_id);
CREATE INDEX IF NOT EXISTS delegations_parent_delegation_id_idx ON public.delegations (parent_delegation_id);
CREATE INDEX IF NOT EXISTS delegation_regions_region_id_idx ON public.delegation_regions (region_id);
CREATE INDEX IF NOT EXISTS sites_workflow_version_id_idx ON public.sites (workflow_version_id);
CREATE INDEX IF NOT EXISTS pmo_rebalance_runs_strategy_id_idx ON public.pmo_rebalance_runs (strategy_id);
CREATE INDEX IF NOT EXISTS pmo_metric_values_metric_key_idx ON public.pmo_metric_values (metric_key);
CREATE INDEX IF NOT EXISTS portfolios_created_by_idx ON public.portfolios (created_by);
CREATE INDEX IF NOT EXISTS portfolio_sites_owner_id_idx ON public.portfolio_sites (owner_id);
CREATE INDEX IF NOT EXISTS portfolio_sites_added_by_idx ON public.portfolio_sites (added_by);
CREATE INDEX IF NOT EXISTS portfolio_status_updates_author_id_idx ON public.portfolio_status_updates (author_id);
CREATE INDEX IF NOT EXISTS stage_definitions_stream_code_idx ON public.stage_definitions (stream_code);
CREATE INDEX IF NOT EXISTS workflow_view_members_view_code_idx ON public.workflow_view_members (view_code);
CREATE INDEX IF NOT EXISTS task_instances_external_party_id_idx ON public.task_instances (external_party_id);
CREATE INDEX IF NOT EXISTS matrix_cells_task_def_id_idx ON public.matrix_cells (task_def_id);
CREATE INDEX IF NOT EXISTS document_type_placements_snag_type_id_idx ON public.document_type_placements (snag_type_id);
CREATE INDEX IF NOT EXISTS document_slots_doc_type_id_idx ON public.document_slots (doc_type_id);
CREATE INDEX IF NOT EXISTS document_blank_forms_doc_type_id_idx ON public.document_blank_forms (doc_type_id);
CREATE INDEX IF NOT EXISTS snags_snag_type_id_idx ON public.snags (snag_type_id);
CREATE INDEX IF NOT EXISTS import_batches_template_version_id_idx ON public.import_batches (template_version_id);
CREATE INDEX IF NOT EXISTS comments_region_id_idx ON public.comments (region_id);
CREATE INDEX IF NOT EXISTS sla_rules_calendar_id_idx ON public.sla_rules (calendar_id);
CREATE INDEX IF NOT EXISTS progress_snapshots_weight_set_id_idx ON public.progress_snapshots (weight_set_id);
CREATE INDEX IF NOT EXISTS message_threads_created_by_idx ON public.message_threads (created_by);
CREATE INDEX IF NOT EXISTS messages_author_id_idx ON public.messages (author_id);
CREATE INDEX IF NOT EXISTS announcements_created_by_idx ON public.announcements (created_by);
CREATE INDEX IF NOT EXISTS announcement_responses_user_id_idx ON public.announcement_responses (user_id);
CREATE INDEX IF NOT EXISTS gis_field_collections_network_id_idx ON public.gis_field_collections (network_id);
CREATE INDEX IF NOT EXISTS gis_ai_drafts_network_id_idx ON public.gis_ai_drafts (network_id);
CREATE INDEX IF NOT EXISTS pmo_baseline_costs_site_id_idx ON public.pmo_baseline_costs (site_id);
CREATE INDEX IF NOT EXISTS pmo_baseline_costs_region_id_idx ON public.pmo_baseline_costs (region_id);
CREATE INDEX IF NOT EXISTS pmo_baseline_cost_matches_region_id_idx ON public.pmo_baseline_cost_matches (region_id);
CREATE INDEX IF NOT EXISTS pmo_baseline_cost_matches_period_id_idx ON public.pmo_baseline_cost_matches (period_id);
CREATE INDEX IF NOT EXISTS attachments_profile_key_idx ON public.attachments (profile_key);
CREATE INDEX IF NOT EXISTS attachment_downloads_attachment_id_idx ON public.attachment_downloads (attachment_id);

ALTER TABLE public.pmo_baseline_cost_matches ADD COLUMN IF NOT EXISTS computed_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.pmo_financial_periods ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.pmo_scenarios ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- The 3 foreign-key columns whose only leading index was partial
-- (user_sessions_user_open, message_attachments_pending and the partial
-- unique template_task_fields_master_col_task_idx): a partial index cannot
-- serve the parent-delete check or a plain leading-column lookup, so each
-- gets a full leading index too (SKILLS-FIX-20261218-08).
CREATE INDEX IF NOT EXISTS user_sessions_user_id_idx ON public.user_sessions (user_id);
CREATE INDEX IF NOT EXISTS message_attachments_uploaded_by_idx ON public.message_attachments (uploaded_by);
CREATE INDEX IF NOT EXISTS template_task_fields_master_col_idx ON public.template_task_fields (master_col);
