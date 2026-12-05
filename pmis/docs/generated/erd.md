# Entity relationship diagram

Generated from `apps/api/prisma/schema.prisma` by `tools/docs/gen-docs.py`. Do not edit by hand; run the script.

144 models. Each line reads "parent has many children"; `|o` marks an optional parent.

```mermaid
erDiagram
  ANNOUNCEMENTS ||--o{ ANNOUNCEMENT_RECIPIENTS : "announcement"
  ANNOUNCEMENTS ||--o{ ANNOUNCEMENT_TARGETS : "announcement"
  ANNOUNCEMENT_RECIPIENTS ||--o{ ANNOUNCEMENT_RESPONSES : "recipient"
  BASELINE_VERSIONS ||--o{ BASELINE_ENTRIES : "version"
  CLUSTERS |o--o{ SITES : "cluster"
  COMMENTS ||--o{ COMMENT_MENTIONS : "comment"
  DELEGATIONS |o--o{ DELEGATIONS : "parent"
  DELEGATIONS ||--o{ DELEGATION_GRANTS : "delegation"
  DELEGATIONS ||--o{ DELEGATION_REGIONS : "delegation"
  DEPARTMENTS |o--o{ USERS : "department"
  DOCUMENT_SLOTS ||--o{ DOCUMENT_FILES : "slot"
  DOCUMENT_TYPES ||--o{ DOCUMENT_BLANK_FORMS : "doc_type"
  DOCUMENT_TYPES ||--o{ DOCUMENT_SLOTS : "doc_type"
  DOCUMENT_TYPES ||--o{ DOCUMENT_TYPE_DRAFTS : "doc_type"
  DOCUMENT_TYPES ||--o{ DOCUMENT_TYPE_PLACEMENTS : "doc_type"
  DOCUMENT_TYPES ||--o{ DOCUMENT_TYPE_VERSIONS : "doc_type"
  EXTERNAL_PARTIES |o--o{ TASK_INSTANCES : "external_party"
  EXTERNAL_PARTIES ||--o{ EXTERNAL_TEAMS : "party"
  FIELD_DEFINITIONS ||--o{ FIELD_LIST_VALUES : "field"
  FIELD_DEFINITIONS ||--o{ FIELD_PERMISSIONS : "field"
  GROUPS |o--o{ DELEGATIONS : "target_group"
  GROUPS ||--o{ GROUP_MEMBERS : "group"
  IMPORT_BATCHES ||--o{ IMPORT_BATCH_ROWS : "batch"
  MASTER_COLUMNS |o--o{ TEMPLATE_TASK_FIELDS : "master_column"
  MASTER_RECONCILIATION_RUNS ||--o{ MASTER_RECONCILIATION_DIFFS : "run"
  MASTER_RECONCILIATION_RUNS ||--o{ MASTER_RECONCILIATION_ROWS : "run"
  MATRIX_CELLS ||--o{ MATRIX_CELL_ASSIGNEES : "cell"
  MEETINGS ||--o{ MEETING_ACTIONS : "meeting"
  MESSAGE_THREADS ||--o{ MESSAGES : "thread"
  MESSAGE_THREADS ||--o{ MESSAGE_PARTICIPANTS : "thread"
  PERMISSION_PROFILES |o--o{ FIELD_PERMISSIONS : "profile"
  PERMISSION_PROFILES |o--o{ ROLES : "default_profile"
  PERMISSION_PROFILES ||--o{ PERMISSION_GRANTS : "profile"
  PERMISSION_PROFILES ||--o{ USER_ROLE_ASSIGNMENT_PROFILES : "profile"
  REGIONS |o--o{ PROGRESS_SNAPSHOTS : "region"
  REGIONS |o--o{ SLA_RULES : "region"
  REGIONS ||--o{ DELEGATION_REGIONS : "region"
  REGIONS ||--o{ ROLE_DEFAULT_REGIONS : "region"
  REGIONS ||--o{ SITES : "region"
  REGIONS ||--o{ USER_ROLE_ASSIGNMENT_REGIONS : "region"
  ROLES |o--o{ DELEGATIONS : "target_role"
  ROLES |o--o{ FIELD_PERMISSIONS : "role"
  ROLES ||--o{ ROLE_DEFAULT_MODULES : "role"
  ROLES ||--o{ ROLE_DEFAULT_REGIONS : "role"
  ROLES ||--o{ USER_ROLE_ASSIGNMENTS : "role"
  SITES |o--o{ CHANGE_REQUESTS : "site"
  SITES |o--o{ WAREHOUSE_SERIALS : "site"
  SITES ||--o{ ACQUISITION_CANDIDATES : "site"
  SITES ||--o{ AS_BUILT_RECORDS : "site"
  SITES ||--o{ BASELINE_ENTRIES : "site"
  SITES ||--o{ DOCUMENT_SLOTS : "site"
  SITES ||--o{ GECOL_RECORDS : "site"
  SITES ||--o{ HLC_RECORDS : "site"
  SITES ||--o{ ISSUES : "site"
  SITES ||--o{ PERMIT_RECORDS : "site"
  SITES ||--o{ PROCUREMENT_RECORDS : "site"
  SITES ||--o{ QUALITY_INSPECTIONS : "site"
  SITES ||--o{ READINESS_HANDOVER : "site"
  SITES ||--o{ RF_DESIGN_RECORDS : "site"
  SITES ||--o{ SNAGS : "site"
  SITES ||--o{ TASK_INSTANCES : "site"
  SITES ||--o{ WAREHOUSE_SITE_QTY : "site"
  SLA_RULES |o--o{ TASK_INSTANCES : "sla_rule"
  SLA_RULE_SETS |o--o{ SLA_RULES : "rule_set"
  SLA_RULE_SETS ||--o{ SLA_RULE_SET_ITEMS : "set"
  SNAGS ||--o{ SNAG_PHOTOS : "snag"
  SNAG_TYPES |o--o{ DOCUMENT_TYPE_PLACEMENTS : "snag_type"
  SNAG_TYPES ||--o{ SNAGS : "snag_type"
  STAGE_DEFINITIONS |o--o{ MATRIX_CELLS : "stage"
  STAGE_DEFINITIONS ||--o{ TASK_DEFINITIONS : "stage"
  TASK_DEFINITIONS |o--o{ DOCUMENT_TYPE_PLACEMENTS : "task_def"
  TASK_DEFINITIONS |o--o{ MATRIX_CELLS : "task_def"
  TASK_DEFINITIONS ||--o{ SLA_RULES : "task_def"
  TASK_DEFINITIONS ||--o{ TASK_INSTANCES : "task_def"
  TASK_DEFINITIONS ||--o{ TASK_PREDECESSORS : "predecessor"
  TASK_DEFINITIONS ||--o{ TASK_PREDECESSORS : "task"
  TASK_INSTANCES |o--o{ COMMENTS : "task"
  TASK_INSTANCES |o--o{ DOCUMENT_SLOTS : "task"
  TASK_INSTANCES |o--o{ SNAGS : "task"
  TASK_INSTANCES ||--o{ TASK_LEVEL_ACTORS : "task"
  TASK_INSTANCES ||--o{ TASK_LEVEL_VOTERS : "task"
  TASK_INSTANCES ||--o{ WORKFLOW_STEPS : "task"
  TEMPLATE_DEFINITIONS ||--o{ TEMPLATE_VERSIONS : "template"
  TEMPLATE_VERSIONS ||--o{ IMPORT_BATCHES : "template_version"
  USERS |o--o{ DELEGATIONS : "target_user"
  USERS |o--o{ LOCAL_CREDENTIALS : "setter"
  USERS |o--o{ USERS : "deleter"
  USERS |o--o{ USERS : "manager"
  USERS |o--o{ USER_ROLE_ASSIGNMENTS : "assigner"
  USERS |o--o{ USER_SESSIONS : "revoker"
  USERS |o--o{ USER_TOTP : "setter"
  USERS ||--o{ ANNOUNCEMENTS : "creator"
  USERS ||--o{ ANNOUNCEMENT_RECIPIENTS : "user"
  USERS ||--o{ AUTH_PENDING : "user"
  USERS ||--o{ DELEGATIONS : "from_user"
  USERS ||--o{ GROUP_MEMBERS : "user"
  USERS ||--o{ LOCAL_CREDENTIALS : "user"
  USERS ||--o{ MESSAGES : "author"
  USERS ||--o{ MESSAGE_PARTICIPANTS : "user"
  USERS ||--o{ MESSAGE_THREADS : "creator"
  USERS ||--o{ USER_RECOVERY_CODES : "user"
  USERS ||--o{ USER_ROLE_ASSIGNMENTS : "user"
  USERS ||--o{ USER_SESSIONS : "user"
  USERS ||--o{ USER_TOTP : "user"
  USER_ROLE_ASSIGNMENTS ||--o{ USER_ROLE_ASSIGNMENT_MODULES : "assignment"
  USER_ROLE_ASSIGNMENTS ||--o{ USER_ROLE_ASSIGNMENT_PROFILES : "assignment"
  USER_ROLE_ASSIGNMENTS ||--o{ USER_ROLE_ASSIGNMENT_REGIONS : "assignment"
  WAREHOUSE_ITEMS ||--o{ WAREHOUSE_SERIALS : "item"
  WEIGHT_ACTIVITIES ||--o{ WEIGHT_ITEMS : "activity"
  WEIGHT_SETS ||--o{ PROGRESS_SNAPSHOTS : "weight_set"
  WEIGHT_SETS ||--o{ WEIGHT_ACTIVITIES : "weight_set"
  WORKFLOW_DEFINITIONS ||--o{ PHASE_GATE_RULES : "workflow"
  WORKFLOW_DEFINITIONS ||--o{ SITES : "workflow"
  WORKFLOW_DEFINITIONS ||--o{ STAGE_DEFINITIONS : "workflow"
  WORKFLOW_DEFINITIONS ||--o{ TASK_DEFINITIONS : "workflow"
  WORKFLOW_DEFINITIONS ||--o{ WORKFLOW_STREAMS : "workflow"
  WORKFLOW_DEFINITIONS ||--o{ WORKFLOW_VIEWS : "workflow"
  WORKFLOW_STREAMS |o--o{ STAGE_DEFINITIONS : "stream"
  WORKFLOW_VIEWS ||--o{ WORKFLOW_VIEW_MEMBERS : "view"
  WORK_CALENDARS ||--o{ HOLIDAYS : "calendar"
  WORK_CALENDARS ||--o{ SLA_RULES : "calendar"
```

## Tables

### acquisition_candidates

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String |  |
| region_id | Int |  |
| candidate_no | String |  |
| latitude | Decimal | optional |
| longitude | Decimal | optional |
| address | String | optional |
| distance_to_nominal_m | Decimal | optional |
| within_search_ring | Boolean | optional |
| submitted_date | DateTime | optional |
| mw_los_check | String | optional |
| test_pit_result | String | optional |
| tss_date | DateTime | optional |
| selected | Boolean |  |
| selection_date | DateTime | optional |
| owner_name | String | optional |
| ownership_type | String | optional |
| contact_person | String | optional |
| phone | String | optional |
| email | String | optional |
| negotiation_start | DateTime | optional |
| contract_no | String | optional |
| contract_signoff_date | DateTime | optional |
| lease_expiry_date | DateTime | optional |
| title_verified | Boolean | optional |
| custom | Json |  |

### announcement_recipients

| Column | Type | Notes |
|---|---|---|
| announcement_id | String |  |
| user_id | String |  |

### announcement_responses

| Column | Type | Notes |
|---|---|---|
| announcement_id | String |  |
| user_id | String |  |
| decision | String |  |
| note | String | optional |
| responded_at | DateTime |  |

### announcement_targets

| Column | Type | Notes |
|---|---|---|
| announcement_id | String |  |
| kind | String |  |
| target_id | String |  |

### announcements

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| title | String |  |
| body | String |  |
| audience_all | Boolean |  |
| created_by | String |  |
| created_at | DateTime |  |

### as_built_records

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String | unique |
| region_id | Int |  |
| submitted_date | DateTime | optional |
| quantities | Json |  |
| custom | Json |  |

### assignment_readiness

| Column | Type | Notes |
|---|---|---|
| procurement_entity_id | String | primary key |
| readiness | String |  |
| ready_date | DateTime | optional |
| open_advances_after_close | Boolean |  |
| updated_at | DateTime |  |

### audit_field_changes

| Column | Type | Notes |
|---|---|---|
| id | BigInt | primary key |
| audit_id | BigInt |  |
| at | DateTime |  |
| actor_id | String | optional |
| on_behalf_of | String | optional |
| action | String |  |
| entity_type | String |  |
| entity_id | String | optional |
| record_id | String | optional |
| site_id | String | optional |
| region_id | Int | optional |
| module_key | String | optional |
| field | String |  |
| field_label_en | String | optional |
| field_label_ar | String | optional |
| old_value | Json | optional |
| new_value | Json | optional |
| ip | String | optional |
| user_agent | String | optional |
| device | Json | optional |
| session_id | String | optional |
| via | String | optional |
| batch_id | String | optional |
| request_id | String | optional |

### audit_log

| Column | Type | Notes |
|---|---|---|
| id | BigInt | primary key |
| at | DateTime |  |
| actor_id | String | optional |
| on_behalf_of | String | optional |
| action | String |  |
| entity_type | String |  |
| entity_id | String | optional |
| site_id | String | optional |
| region_id | Int | optional |
| before | Json | optional |
| after | Json | optional |
| reason | String | optional |
| is_admin_override | Boolean |  |
| ip | String | optional |
| user_agent | String | optional |
| request_id | String | optional |
| module_key | String | optional |
| session_id | String | optional |
| auth_method | String | optional |
| mfa | Boolean | optional |
| stepup_verified | Boolean | optional |
| via | String | optional |
| batch_id | String | optional |
| batch_row | String | optional |
| device | Json | optional |
| job_name | String | optional |

### auth_pending

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| token_hash | String | unique |
| user_id | String |  |
| kind | String |  |
| created_at | DateTime |  |
| expires_at | DateTime |  |
| used_at | DateTime | optional |
| ip | String | optional |

### baseline_entries

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| version_id | String |  |
| site_id | String |  |
| region_id | Int |  |
| milestone_code | String |  |
| baseline_date | DateTime | optional |
| planned_start | DateTime | optional |

### baseline_versions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| version | Int | unique |
| label | String | optional |
| status | String |  |
| approved_by | String | optional |
| approved_at | DateTime | optional |
| created_at | DateTime |  |

### change_requests

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| change_code | String | unique |
| site_id | String | optional |
| region_id | Int | optional |
| is_global | Boolean |  |
| kind | ChangeKind |  |
| scope_item | String | optional |
| old_value | String | optional |
| new_value | String | optional |
| reason | String | optional |
| request_date | DateTime | optional |
| status | ChangeStatus |  |
| approved_by | String | optional |
| approval_date | DateTime | optional |
| ticket_id | String | optional |
| requested_by | String |  |
| suspension_start | DateTime | optional |
| resumption_date | DateTime | optional |
| paired_change_id | String | optional |
| shift_working_days | Int | optional |
| custom | Json |  |

### clusters

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| cluster_code | String | unique |
| name | String | optional |
| region_id | Int | optional |
| is_global | Boolean |  |
| kpi_acceptance_date | DateTime | optional |
| kpi_source_date | DateTime | optional |
| kpi_validated | Boolean |  |

### comment_mentions

| Column | Type | Notes |
|---|---|---|
| comment_id | String |  |
| user_id | String |  |

### comments

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| task_id | String | optional |
| region_id | Int |  |
| entity_type | String | optional |
| entity_id | String | optional |
| author_id | String |  |
| body | String |  |
| is_rejection_note | Boolean |  |
| created_at | DateTime |  |

### delegation_grants

| Column | Type | Notes |
|---|---|---|
| delegation_id | String |  |
| module_key | String |  |
| action | PermissionAction |  |

### delegation_regions

| Column | Type | Notes |
|---|---|---|
| delegation_id | String |  |
| region_id | Int |  |

### delegations

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| from_user_id | String |  |
| target_kind | DelegationTarget |  |
| target_user_id | String | optional |
| target_role_id | String | optional |
| target_group_id | String | optional |
| parent_delegation_id | String | optional |
| is_full | Boolean |  |
| all_regions | Boolean |  |
| allow_redelegate | Boolean |  |
| valid_from | DateTime |  |
| valid_to | DateTime | optional |
| revoked | Boolean |  |
| revoked_at | DateTime | optional |
| revoked_by | String | optional |
| reason | String | optional |
| created_at | DateTime |  |

### departments

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| is_active | Boolean |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### deployments

| Column | Type | Notes |
|---|---|---|
| id | BigInt | primary key |
| deployed_at | DateTime |  |
| version | String |  |
| git_sha | String | optional |
| migrations | String[] |  |
| deployed_by | String | optional |
| host | String | optional |
| detail | Json | optional |

### document_blank_forms

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| doc_type_id | String |  |
| original_name | String |  |
| storage_key | String |  |
| mime_type | String |  |
| ext | String |  |
| size_bytes | BigInt |  |
| sha256 | String |  |
| uploaded_by | String |  |
| uploaded_at | DateTime |  |

### document_export_jobs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| requested_by | String |  |
| scope | Json |  |
| status | String |  |
| progress | Decimal |  |
| file_count | Int | optional |
| size_bytes | BigInt | optional |
| storage_key | String | optional |
| error | String | optional |
| created_at | DateTime |  |
| finished_at | DateTime | optional |
| expires_at | DateTime | optional |

### document_files

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| slot_id | String |  |
| file_group_id | String |  |
| version | Int |  |
| is_current | Boolean |  |
| original_name | String |  |
| stored_name | String |  |
| storage_key | String |  |
| mime_type | String |  |
| size_bytes | BigInt |  |
| sha256 | String |  |
| uploaded_by | String |  |
| uploaded_at | DateTime |  |
| approved_date | DateTime | optional |
| ext | String | optional |
| capture_date | DateTime | optional |
| unknown_capture_date | Boolean |  |
| superseded_by | String | optional |
| withdrawn_at | DateTime | optional |
| withdrawn_by | String | optional |

### document_record_snapshots

| Column | Type | Notes |
|---|---|---|
| entity_id | String | primary key |
| taken_at | DateTime |  |

### document_slots

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| task_id | String | optional |
| site_id | String |  |
| region_id | Int |  |
| doc_type_id | String |  |
| candidate_label | String | optional |
| status | DocStatus |  |
| reject_reason | String | optional |
| valid_to | DateTime | optional |
| created_at | DateTime |  |
| doc_type_version_id | String | optional |
| conditional_declared | Boolean |  |
| updated_at | DateTime |  |
| register_entity_id | String | optional |
| register_key | String | optional |

### document_task_snapshots

| Column | Type | Notes |
|---|---|---|
| task_id | String | primary key |
| taken_at | DateTime |  |

### document_type_drafts

| Column | Type | Notes |
|---|---|---|
| doc_type_id | String | primary key |
| spec | Json |  |
| updated_at | DateTime |  |
| updated_by | String | optional |

### document_type_placements

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| doc_type_id | String |  |
| kind | DocPlacementKind |  |
| task_def_id | String | optional |
| snag_type_id | String | optional |
| register_key | String | optional |
| record_type | String | optional |

### document_type_versions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| doc_type_id | String |  |
| version_no | Int |  |
| spec | Json |  |
| is_mandatory | Boolean |  |
| is_active | Boolean |  |
| effective_from | DateTime |  |
| apply_to | String |  |
| reason | String |  |
| affected_open_tasks | Int |  |
| published_by | String | optional |
| published_at | DateTime |  |

### document_types

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| kind | DocKind |  |
| is_mandatory | Boolean |  |
| condition_rule | Json | optional |
| formats | String[] |  |
| max_size_mb | Int |  |
| min_files | Int |  |
| max_files | Int | optional |
| photo_rules | Json | optional |
| has_expiry | Boolean |  |
| expiry_field | String | optional |
| blank_form_file_id | String | optional |
| applies_to | AppliesTo |  |
| is_active | Boolean |  |
| version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| form_kind | String | optional |
| published_version | Int |  |
| lib_managed | Boolean |  |
| needs_review | Boolean |  |

### email_change_requests

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| user_id | String |  |
| old_email | String |  |
| new_email | String |  |
| status | String |  |
| requested_at | DateTime |  |
| decided_at | DateTime | optional |
| decided_by | String | optional |
| decision_reason | String | optional |

### entity_aliases

| Column | Type | Notes |
|---|---|---|
| kind | String |  |
| alias | String |  |
| label | String |  |
| target_id | String |  |
| source | String |  |
| is_active | Boolean |  |
| note | String | optional |
| updated_by | String | optional |
| updated_at | DateTime |  |

### external_parties

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| name | String | unique |
| type | ExternalPartyType |  |
| company_type | String | optional |
| contract_ref | String | optional |
| contract_start | DateTime | optional |
| contract_end | DateTime | optional |
| is_active | Boolean |  |
| custom | Json |  |

### external_teams

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| party_id | String |  |
| name | String |  |
| team_type | String | optional |
| specialization | String | optional |
| is_active | Boolean |  |

### field_definitions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| entity_type | FieldEntityType |  |
| task_code | String | optional |
| code | String |  |
| label_en | String |  |
| label_ar | String | optional |
| data_type | FieldDataType |  |
| required | Boolean |  |
| validation | Json | optional |
| default_value | Json | optional |
| section | String | optional |
| sort_order | Int |  |
| in_templates | Boolean |  |
| in_exports | Boolean |  |
| master_export_column | String | optional |
| in_list_filters | Boolean |  |
| is_active | Boolean |  |
| version | Int |  |
| effective_from | DateTime |  |
| reason | String | optional |
| changed_by | String | optional |
| changed_at | DateTime |  |

### field_list_values

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| field_id | String |  |
| code | String |  |
| label_en | String |  |
| label_ar | String | optional |
| sort_order | Int |  |
| is_active | Boolean |  |

### field_permissions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| field_id | String |  |
| role_id | String | optional |
| profile_id | String | optional |
| access | FieldAccess |  |

### field_set_versions

| Column | Type | Notes |
|---|---|---|
| entity_type | FieldEntityType | primary key |
| version | Int |  |
| updated_at | DateTime |  |

### gecol_records

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String | unique |
| region_id | Int |  |
| pr_no | String | optional |
| contractor | String | optional |
| survey_date | DateTime | optional |
| layout_received | DateTime | optional |
| layout_approved | DateTime | optional |
| notice_date | DateTime | optional |
| mos_date | DateTime | optional |
| installation_finish | DateTime | optional |
| aat_acceptance_date | DateTime | optional |
| docs_approval_date | DateTime | optional |
| meter_no | String | optional |
| power_on_date | DateTime | optional |
| billing_conversion_date | DateTime | optional |
| status | String | optional |
| remark | String | optional |
| custom | Json |  |
| request_date | DateTime | optional |
| register_record_id | String | optional |
| record_version | Int | optional |

### group_members

| Column | Type | Notes |
|---|---|---|
| group_id | String |  |
| user_id | String |  |
| added_at | DateTime |  |

### groups

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| name | String | unique |
| description | String | optional |
| is_system_admins | Boolean |  |
| is_active | Boolean |  |
| created_at | DateTime |  |

### hlc_records

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String | unique |
| region_id | Int |  |
| request_no | String | optional |
| request_date | DateTime | optional |
| fiber_uplink | String | optional |
| fiber_status | String | optional |
| internal_fiber_team | String | optional |
| installation_date | DateTime | optional |
| tx_link_tested_date | DateTime | optional |
| status | String | optional |
| remark | String | optional |
| custom | Json |  |
| register_record_id | String | optional |
| record_version | Int | optional |
| link_received_date | DateTime | optional |
| in_service_date | DateTime | optional |
| procurement_record_id | String | optional |

### holidays

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| calendar_id | String |  |
| date | DateTime |  |
| name | String |  |
| name_ar | String | optional |
| kind | String |  |
| tentative | Boolean |  |
| note | String | optional |
| version | Int |  |
| confirmed_at | DateTime | optional |
| confirmed_by | String | optional |

### import_batch_jobs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| batch_id | String |  |
| kind | String |  |
| action | String | optional |
| scope | String | optional |
| items | Json | optional |
| note | String | optional |
| actor_id | String |  |
| stepup_verified | Boolean |  |
| stepup_until | DateTime | optional |
| session_id | String | optional |
| auth_method | String | optional |
| mfa | Boolean | optional |
| request_id | String | optional |
| prev_status | String |  |
| state | String |  |
| rows_total | Int |  |
| rows_done | Int |  |
| pos | Int |  |
| n_submitted | Int |  |
| n_decided | Int |  |
| n_approved | Int |  |
| n_rejected | Int |  |
| n_failed | Int |  |
| n_held | Int |  |
| n_saved | Int |  |
| failed | Json |  |
| chunks | Int |  |
| error | String | optional |
| created_at | DateTime |  |
| heartbeat_at | DateTime |  |
| finished_at | DateTime | optional |

### import_batch_rows

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| batch_id | String |  |
| row_no | Int |  |
| site_code | String | optional |
| region_id | Int | optional |
| target_entity | String |  |
| target_id | String | optional |
| action | String |  |
| payload | Json |  |
| diff | Json | optional |
| errors | Json | optional |
| decision | String |  |
| decided_by | String | optional |
| decided_at | DateTime | optional |
| decision_note | String | optional |
| sheet | String |  |
| row_key | String | optional |
| site_id | String | optional |
| record_type | String | optional |
| matched_entity_id | String | optional |
| base_record_id | String | optional |
| register_record_id | String | optional |
| hold_reason | String | optional |
| decided_role | String | optional |
| task_instance_id | String | optional |
| task_code | String | optional |
| warnings | Json | optional |
| ord | Int |  |
| source_ref | String | optional |
| task_submitted_at | DateTime | optional |
| site_draft_id | String | optional |

### import_batches

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| template_version_id | String |  |
| source | String |  |
| file_name | String |  |
| file_sha256 | String |  |
| status | String |  |
| uploaded_by | String |  |
| region_scope | Int[] |  |
| rows_total | Int |  |
| rows_error | Int |  |
| approve_mode | String | optional |
| created_at | DateTime |  |
| approved_at | DateTime | optional |
| register_key | String | optional |
| task_id | String | optional |
| site_id | String | optional |
| version | Int |  |
| note | String | optional |
| submitted_at | DateTime | optional |
| submitted_by | String | optional |
| closed_at | DateTime | optional |
| stream_code | String | optional |
| entity | String | optional |
| group_id | String | optional |
| part_sheet | String | optional |
| mode | String |  |
| file_template_version | Int | optional |

### intake_staged

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| batch | String |  |
| kind | String |  |
| value | String |  |
| value_norm | String |  |
| source | String | optional |
| decision | String |  |
| top_score | Int | optional |
| candidates | Json |  |
| preselected | Boolean |  |
| status | String |  |
| target_id | String | optional |
| decided_by | String | optional |
| decided_at | DateTime | optional |
| decision_note | String | optional |
| created_by | String | optional |
| created_at | DateTime |  |

### issues

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String |  |
| region_id | Int |  |
| title | String |  |
| detail | String | optional |
| owner_id | String | optional |
| owner_text | String | optional |
| party_id | String | optional |
| raised_date | DateTime |  |
| due_date | DateTime | optional |
| status | RegisterStatus |  |
| closed_date | DateTime | optional |
| delay_days | Int | optional |
| custom | Json |  |

### job_runs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| name | String |  |
| started_at | DateTime |  |
| finished_at | DateTime | optional |
| outcome | String |  |
| rows | BigInt | optional |
| error | String | optional |
| detail | Json | optional |
| host | String | optional |

### list_catalogues

| Column | Type | Notes |
|---|---|---|
| code | String | primary key |
| name_en | String |  |
| name_ar | String | optional |
| description | String | optional |
| critical | Boolean |  |
| status | String |  |
| allow_other | Boolean |  |
| is_active | Boolean |  |
| version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| updated_by | String | optional |

### list_values

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| catalogue_code | String |  |
| code | String |  |
| label_en | String |  |
| label_ar | String | optional |
| aliases | String[] |  |
| groups | String[] |  |
| sort_order | Int |  |
| is_active | Boolean |  |
| version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| updated_by | String | optional |

### local_credentials

| Column | Type | Notes |
|---|---|---|
| user_id | String | primary key |
| password_hash | String |  |
| must_change | Boolean |  |
| enabled | Boolean |  |
| set_at | DateTime |  |
| set_by | String | optional |
| failed_count | Int |  |
| locked_until | DateTime | optional |
| last_success_at | DateTime | optional |

### master_columns

| Column | Type | Notes |
|---|---|---|
| ord | Int | primary key |
| letter | String | unique |
| group_top | String | optional |
| group_mid | String | optional |
| name | String | optional |
| header | String | unique |
| owner | String |  |
| is_active | Boolean |  |

### master_reconciliation_diffs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| run_id | String |  |
| ord | Int |  |
| sheet | String |  |
| row_no | Int | optional |
| source_ref | String | optional |
| site_code | String | optional |
| site_id | String | optional |
| region_id | Int | optional |
| master_col | String | optional |
| header | String | optional |
| field | String | optional |
| master_value | String | optional |
| pmis_value | String | optional |
| kind | String |  |
| reason | String |  |
| applicable | Boolean |  |
| resolution | String |  |
| resolution_note | String | optional |
| resolved_by | String | optional |
| resolved_at | DateTime | optional |

### master_reconciliation_rows

| Column | Type | Notes |
|---|---|---|
| run_id | String |  |
| row_no | Int |  |
| site_code | String | optional |
| site_id | String | optional |
| region_id | Int | optional |
| cells | Json |  |

### master_reconciliation_runs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| file_name | String |  |
| file_sha256 | String |  |
| file_size | BigInt |  |
| storage_key | String | optional |
| structure | Json |  |
| summary | Json |  |
| status | String |  |
| created_by | String |  |
| created_at | DateTime |  |
| applied_by | String | optional |
| applied_at | DateTime | optional |
| apply_reason | String | optional |
| apply_mode | String | optional |
| group_id | String | optional |
| outcome | Json | optional |
| version | Int |  |

### matrix_cell_assignees

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| cell_id | String |  |
| kind | AssigneeKind |  |
| ref_id | String |  |

### matrix_cells

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| stage_id | String | optional |
| register_key | String | optional |
| task_def_id | String | optional |
| level | Int |  |
| rule | MatrixRule |  |
| region_id | Int | optional |
| is_global | Boolean |  |
| updated_by | String | optional |
| updated_at | DateTime |  |
| retired_at | DateTime | optional |

### matrix_state

| Column | Type | Notes |
|---|---|---|
| id | Boolean | primary key |
| revision | Int |  |
| updated_by | String | optional |
| updated_at | DateTime |  |

### meeting_actions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| meeting_id | String |  |
| description | String |  |
| owner_id | String | optional |
| due_date | DateTime | optional |
| status | RegisterStatus |  |
| site_id | String | optional |

### meetings

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| title | String |  |
| meeting_date | DateTime |  |
| region_id | Int | optional |
| is_global | Boolean |  |
| attendees | Json | optional |
| minutes | String | optional |
| custom | Json |  |

### message_participants

| Column | Type | Notes |
|---|---|---|
| thread_id | String |  |
| user_id | String |  |
| last_read_at | DateTime | optional |

### message_threads

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| subject | String |  |
| created_by | String |  |
| created_at | DateTime |  |
| last_message_at | DateTime |  |

### messages

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| thread_id | String |  |
| author_id | String |  |
| body | String |  |
| is_original | Boolean |  |
| created_at | DateTime |  |

### notifications

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| user_id | String |  |
| channel | NotifyChannel |  |
| kind | String |  |
| title | String |  |
| body | String | optional |
| task_id | String | optional |
| link | String | optional |
| read_at | DateTime | optional |
| snoozed_until | DateTime | optional |
| region_id | Int | optional |
| module_key | String | optional |
| sent_at | DateTime | optional |
| created_at | DateTime |  |

### permission_grants

| Column | Type | Notes |
|---|---|---|
| profile_id | String |  |
| module_key | String |  |
| action | PermissionAction |  |

### permission_profiles

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| description | String | optional |
| is_active | Boolean |  |
| version | Int |  |
| reason | String | optional |
| changed_by | String | optional |
| changed_at | DateTime |  |

### permit_records

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String |  |
| region_id | Int |  |
| permit_type | String |  |
| applied_date | DateTime | optional |
| status | String | optional |
| valid_from | DateTime | optional |
| valid_to | DateTime | optional |
| has_expiry | Boolean | optional |
| na_reason | String | optional |
| na_approved_by | String | optional |
| hse_checks | Json | optional |
| stop_work | Boolean |  |
| stop_lifted_date | DateTime | optional |
| remark | String | optional |
| custom | Json |  |
| register_record_id | String | optional |
| record_version | Int | optional |

### permit_types

| Column | Type | Notes |
|---|---|---|
| code | String | primary key |
| name_ar | String | optional |
| kind | String |  |
| has_expiry | Boolean |  |
| sort_order | Int |  |
| is_active | Boolean |  |
| stream | String | optional |

### phase_gate_rules

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| workflow_id | String |  |
| link_code | String |  |
| seq | Int |  |
| name_en | String |  |
| name_ar | String | optional |
| from_code | String |  |
| to_code | String |  |
| conditions | Json | optional |
| min_wd | Int |  |
| max_wd | Int |  |
| master_export_column | String | optional |
| is_active | Boolean |  |
| custom | Json |  |

### procurement_records

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String |  |
| region_id | Int |  |
| scope | String |  |
| delivery | String | optional |
| pr_no | String | optional |
| pr_date | DateTime | optional |
| po_wo_no | String | optional |
| po_wo_date | DateTime | optional |
| party_id | String | optional |
| team_id | String | optional |
| order_status | String | optional |
| remark | String | optional |
| custom | Json |  |
| register_record_id | String | optional |
| record_version | Int | optional |
| hlc_approval_date | DateTime | optional |

### progress_snapshots

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| snapshot_date | DateTime |  |
| weight_set_id | String |  |
| region_id | Int | optional |
| is_global | Boolean |  |
| actual_pct | Decimal |  |
| planned_pct | Decimal | optional |
| spi | Decimal | optional |
| plan_coverage | Decimal | optional |
| health_index | Decimal | optional |
| values | Json |  |
| created_at | DateTime |  |

### quality_inspections

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| record_code | String | unique |
| record_type | String |  |
| site_id | String |  |
| region_id | Int |  |
| stage | String | optional |
| activity | String | optional |
| point_type | String | optional |
| description | String | optional |
| severity | String | optional |
| team | String | optional |
| party_id | String | optional |
| raised_date | DateTime | optional |
| target_date | DateTime | optional |
| result | String | optional |
| closed_date | DateTime | optional |
| released_by | String | optional |
| root_cause | String | optional |
| linked_record_code | String | optional |
| na_reason | String | optional |
| status | String | optional |
| blocking | Boolean |  |
| snag_id | String | optional |
| custom | Json |  |

### readiness_handover

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String | unique |
| region_id | Int |  |
| commissioning_power_safe | Boolean | optional |
| uplink_ready_date | DateTime | optional |
| om_checklist | String | optional |
| na_reason | String | optional |
| om_accepted_by | String | optional |
| om_acceptance_date | DateTime | optional |
| site_access_keys_handed | Boolean | optional |
| hoto_package_date | DateTime | optional |
| legacy_handover_date | DateTime | optional |
| obligations_closure_date | DateTime | optional |
| closure_approved_by | String | optional |
| closure_approval_date | DateTime | optional |
| closure_ready | Boolean |  |
| custom | Json |  |

### region_aliases

| Column | Type | Notes |
|---|---|---|
| alias | String | primary key |
| label | String |  |
| region_id | Int |  |
| is_active | Boolean |  |
| note | String | optional |
| updated_by | String | optional |
| updated_at | DateTime |  |

### regions

| Column | Type | Notes |
|---|---|---|
| id | Int | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| is_active | Boolean |  |
| sort_order | Int |  |
| version | Int |  |

### register_definitions

| Column | Type | Notes |
|---|---|---|
| register_key | String | primary key |
| name_en | String |  |
| name_ar | String | optional |
| module_key | String |  |
| kind | String |  |
| site_scoped | Boolean |  |
| multiple_per_site | Boolean |  |
| record_types | String[] |  |
| approval_levels | Int |  |
| rules | Json |  |
| enabled | Boolean |  |
| sort_order | Int |  |
| is_active | Boolean |  |

### register_fields

| Column | Type | Notes |
|---|---|---|
| register_key | String |  |
| code | String |  |
| label_en | String |  |
| label_ar | String | optional |
| field_type | String |  |
| required | Boolean |  |
| is_actual | Boolean |  |
| derived | Boolean |  |
| options | Json | optional |
| in_list | Boolean |  |
| section | String | optional |
| sort_order | Int |  |
| is_active | Boolean |  |
| list_catalogue | String | optional |

### register_header_aliases

| Column | Type | Notes |
|---|---|---|
| register | String |  |
| template_header | String |  |
| alias | String |  |
| label | String |  |
| is_active | Boolean |  |
| updated_by | String | optional |
| updated_at | DateTime |  |

### register_level_actors

| Column | Type | Notes |
|---|---|---|
| record_id | String |  |
| level | Int |  |
| user_id | String |  |
| how | String |  |
| acted_at | DateTime |  |

### register_level_voters

| Column | Type | Notes |
|---|---|---|
| record_id | String |  |
| level | Int |  |
| round | Int |  |
| user_id | String |  |
| voted_at | DateTime | optional |

### register_records

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| entity_id | String |  |
| version_no | Int |  |
| supersedes_id | String | optional |
| is_current | Boolean |  |
| register_key | String |  |
| record_type | String | optional |
| site_id | String | optional |
| region_id | Int | optional |
| is_global | Boolean |  |
| state | String |  |
| current_level | Int |  |
| levels_required | Int |  |
| path_frozen_at | DateTime | optional |
| level_round | Int |  |
| level_opened_at | DateTime | optional |
| ball_in_court_user_id | String | optional |
| return_count | Int |  |
| last_return_note | String | optional |
| self_approval | Boolean |  |
| task_id | String | optional |
| data | Json |  |
| custom | Json |  |
| external_party_id | String | optional |
| source | String |  |
| batch_row_id | String | optional |
| version | Int |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| submitted_at | DateTime | optional |
| approved_at | DateTime | optional |
| approved_by | String | optional |
| voided_at | DateTime | optional |
| voided_by | String | optional |
| void_reason | String | optional |

### register_steps

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| record_id | String |  |
| level | Int |  |
| action | String |  |
| acted_by | String | optional |
| note | String | optional |
| before_state | String | optional |
| after_state | String | optional |
| stepup_verified | Boolean |  |
| self_approval | Boolean |  |
| batch_row_id | String | optional |
| created_at | DateTime |  |

### register_task_sources

| Column | Type | Notes |
|---|---|---|
| register_key | String |  |
| task_code | String |  |
| date_field | String |  |
| data_eq | Json |  |
| data_in | Json |  |
| sort_order | Int |  |
| is_active | Boolean |  |

### rf_design_records

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String | unique |
| region_id | Int |  |
| nominal_plan_issue_date | DateTime | optional |
| nominal_lat | Decimal | optional |
| nominal_lon | Decimal | optional |
| search_ring_radius_m | Int | optional |
| search_ring_received_date | DateTime | optional |
| deviation_from_nominal_m | Decimal | optional |
| antenna_height_m | Decimal | optional |
| sectors | Int | optional |
| azimuths | String | optional |
| tilt | String | optional |
| tss_plan_date | DateTime | optional |
| custom | Json |  |

### risks

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| risk_code | String | unique |
| statement | String |  |
| category | String | optional |
| scope | String | optional |
| affected_sites | Int | optional |
| probability | Int |  |
| impact | Int |  |
| response | String | optional |
| mitigation | String | optional |
| risk_owner | String | optional |
| action_owner | String | optional |
| target_date | DateTime | optional |
| status | RegisterStatus |  |
| trend | String | optional |
| last_review | DateTime | optional |
| next_review | DateTime | optional |
| region_id | Int | optional |
| is_global | Boolean |  |
| custom | Json |  |

### role_aliases

| Column | Type | Notes |
|---|---|---|
| alias | String | primary key |
| label | String |  |
| role_id | String | optional |
| status | String |  |
| is_active | Boolean |  |
| note | String | optional |
| updated_by | String | optional |
| updated_at | DateTime |  |

### role_default_modules

| Column | Type | Notes |
|---|---|---|
| role_id | String |  |
| module_key | String |  |

### role_default_regions

| Column | Type | Notes |
|---|---|---|
| role_id | String |  |
| region_id | Int |  |

### roles

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| description_en | String | optional |
| description_ar | String | optional |
| team | TeamKind |  |
| default_profile_id | String | optional |
| default_all_regions | Boolean |  |
| default_all_modules | Boolean |  |
| can_hold_matrix_levels | Boolean |  |
| sort | Int |  |
| is_active | Boolean |  |

### scenario_rule_state

| Column | Type | Notes |
|---|---|---|
| id | Boolean | primary key |
| version | Int |  |

### scenario_task_rules

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| workflow_id | String |  |
| task_code | String |  |
| scenario | DeliveryScenario | optional |
| rule | String |  |
| flag_expr | String | optional |
| reason | String |  |
| version | Int |  |
| is_active | Boolean |  |
| created_by | String | optional |
| created_at | DateTime |  |
| retired_by | String | optional |
| retired_at | DateTime | optional |

### security_alerts

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| created_at | DateTime |  |
| rule | String |  |
| severity | String |  |
| status | String |  |
| title | String |  |
| detail | Json | optional |
| dedup_key | String | unique |
| user_id | String | optional |
| ip | String | optional |
| acknowledged_at | DateTime | optional |
| acknowledged_by | String | optional |
| ack_note | String | optional |

### security_log

| Column | Type | Notes |
|---|---|---|
| id | BigInt | primary key |
| at | DateTime |  |
| event | String |  |
| outcome | String |  |
| user_id | String | optional |
| actor_id | String | optional |
| identifier_hash | String | optional |
| client_type | String |  |
| ip | String | optional |
| user_agent | String | optional |
| device | Json | optional |
| session_id | String | optional |
| request_id | String | optional |
| detail | Json | optional |

### settings

| Column | Type | Notes |
|---|---|---|
| key | String | primary key |
| value | Json |  |
| description | String | optional |
| updated_by | String | optional |
| updated_at | DateTime |  |

### site_drafts

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_code | String |  |
| region_id | Int |  |
| data | Json |  |
| status | String |  |
| version | Int |  |
| created_by | String |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| submitted_by | String | optional |
| submitted_at | DateTime | optional |
| decided_by | String | optional |
| decided_at | DateTime | optional |
| decision_note | String | optional |
| return_count | Int |  |
| last_return_note | String | optional |
| self_approval | Boolean |  |
| site_id | String | optional |
| batch_id | String | optional |
| batch_row_id | String | optional |

### site_gate_events

| Column | Type | Notes |
|---|---|---|
| id | BigInt | primary key |
| site_id | String |  |
| region_id | Int |  |
| gate_code | String |  |
| event | String |  |
| status | String |  |
| gate_date | DateTime | optional |
| previous_date | DateTime | optional |
| shifted | Boolean |  |
| cause | Json |  |
| at | DateTime |  |

### site_gate_state

| Column | Type | Notes |
|---|---|---|
| site_id | String |  |
| gate_code | String |  |
| is_open | Boolean |  |
| since | DateTime |  |
| status | String | optional |
| gate_date | DateTime | optional |

### site_scope_exceptions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String |  |
| region_id | Int |  |
| task_code | String |  |
| reason | String |  |
| change_request_id | String | optional |
| approved_by | String |  |
| approved_at | DateTime |  |
| revoked_by | String | optional |
| revoked_at | DateTime | optional |
| revoke_reason | String | optional |

### site_snapshots

| Column | Type | Notes |
|---|---|---|
| snapshot_date | DateTime |  |
| site_id | String |  |
| region_id | Int |  |
| cluster_code | String | optional |
| scenario | String | optional |
| weight_set_id | String | optional |
| overall_status | String |  |
| ms | Json |  |
| streams | Json |  |
| items | Json |  |
| progress_pct | Decimal | optional |
| created_at | DateTime |  |

### sites

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_code | String | unique |
| owner_site_id | String | optional |
| name | String |  |
| name_ar | String | optional |
| region_id | Int |  |
| workflow_version_id | String |  |
| sub_region | String | optional |
| cluster_id | String | optional |
| latitude | Decimal | optional |
| longitude | Decimal | optional |
| address | String | optional |
| site_type | String | optional |
| site_scenario | String | optional |
| uplink_site | String | optional |
| tower_owner | String | optional |
| existing_or_new | String | optional |
| rt_or_gf | String | optional |
| tower_type | String | optional |
| tower_height_m | Decimal | optional |
| config_summary | String | optional |
| rf_survey_date | DateTime | optional |
| acquisition_date | DateTime | optional |
| project_phase | String | optional |
| delivery_batch | String | optional |
| delivery_scenario | DeliveryScenario | optional |
| cw_delivery_model | String | optional |
| scope_tower_erection | ScopeFlag |  |
| scope_site_adaption | ScopeFlag |  |
| scope_gecol_power | ScopeFlag |  |
| scope_hlc_fiber | ScopeFlag |  |
| scope_te_full | ScopeFlag |  |
| scope_te_ip_router_only | ScopeFlag |  |
| overall_status | OverallStatus |  |
| current_milestone | String | optional |
| next_milestone | String | optional |
| is_active | Boolean |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| custom | Json |  |

### sla_master_columns

| Column | Type | Notes |
|---|---|---|
| seq | Int | primary key |
| master_column | String | unique |
| sla_code | String | unique |
| name_en | String |  |
| from_to | String |  |
| applies_when | String |  |
| task_code | String | optional |
| flag_condition | String | optional |
| inherited | Boolean |  |
| note | String | optional |

### sla_rule_set_items

| Column | Type | Notes |
|---|---|---|
| set_id | String |  |
| task_def_id | String |  |
| min_working_days | Int |  |
| max_working_days | Int |  |
| start_ref | String |  |
| end_ref | String | optional |
| calendar_id | String |  |
| code | String | optional |
| overrides | Json |  |
| pending_confirmation | Boolean |  |

### sla_rule_sets

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| version | Int | unique |
| status | String |  |
| effective_from | DateTime | optional |
| effective_to | DateTime | optional |
| base_version | Int | optional |
| reason | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| published_by | String | optional |
| published_at | DateTime | optional |
| apply_to_open_tasks | Boolean | optional |
| apply_pending | Boolean |  |
| affected_open_tasks | Int | optional |
| row_version | Int |  |

### sla_rules

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| task_def_id | String |  |
| min_working_days | Int |  |
| max_working_days | Int |  |
| start_event | String |  |
| scenario | DeliveryScenario | optional |
| region_id | Int | optional |
| calendar_id | String |  |
| effective_from | DateTime |  |
| effective_to | DateTime | optional |
| reason | String |  |
| changed_by | String |  |
| changed_at | DateTime |  |
| start_ref | String | optional |
| end_ref | String | optional |
| code | String | optional |
| rule_set_id | String | optional |
| pending_confirmation | Boolean |  |

### snag_photos

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| snag_id | String |  |
| shot_type | String | optional |
| storage_key | String |  |
| mime_type | String |  |
| size_bytes | BigInt |  |
| sha256 | String |  |
| exif_date | DateTime | optional |
| unknown_capture_date | Boolean |  |
| before_snag_raised | Boolean |  |
| gps_lat | Decimal | optional |
| gps_lon | Decimal | optional |
| distance_m | Decimal | optional |
| geofence_result | GeofenceResult |  |
| geofence_radius_m | Int |  |
| captured_in_app | Boolean |  |
| stamp_meta | Json | optional |
| uploaded_by | String |  |
| uploaded_at | DateTime |  |
| review_note | String | optional |
| ext | String | optional |
| withdrawn_at | DateTime | optional |
| withdrawn_by | String | optional |
| rejected_at | DateTime | optional |

### snag_types

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| min_photos | Int |  |
| required_shots | Json | optional |
| formats | String[] |  |
| max_size_mb | Int |  |
| blocks_preliminary_acceptance | Boolean |  |
| is_active | Boolean |  |
| version | Int |  |

### snags

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String |  |
| region_id | Int |  |
| task_id | String | optional |
| snag_type_id | String |  |
| scope | String |  |
| stage_ref | String | optional |
| description | String |  |
| severity | String | optional |
| status | SnagStatus |  |
| raised_by | String |  |
| raised_at | DateTime |  |
| target_date | DateTime | optional |
| closed_at | DateTime | optional |
| closed_by | String | optional |
| responsible_party_id | String | optional |
| title | String | optional |
| version | Int |  |
| return_count | Int |  |
| last_return_note | String | optional |
| ball_in_court_user_id | String | optional |
| submitted_at | DateTime | optional |
| submitted_by | String | optional |
| self_approval | Boolean |  |
| updated_at | DateTime |  |

### stage_definitions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| workflow_id | String |  |
| code | String |  |
| seq | Int |  |
| name_en | String |  |
| name_ar | String | optional |
| milestone_name | String |  |
| master_export_column | String | optional |
| counts_in_project_status | Boolean |  |
| approval_levels | Int |  |
| is_active | Boolean |  |
| stream_code | String | optional |
| custom | Json |  |

### status_updates

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| scope | String |  |
| region_id | Int | optional |
| team | String | optional |
| week_start | DateTime |  |
| health | String |  |
| summary | String |  |
| author_id | String |  |
| version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### system_log

| Column | Type | Notes |
|---|---|---|
| id | BigInt | primary key |
| at | DateTime |  |
| level | LogLevel |  |
| source | String |  |
| message | String |  |
| context | Json | optional |
| user_id | String | optional |
| request_id | String | optional |

### task_definitions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| workflow_id | String |  |
| code | String |  |
| stage_id | String |  |
| sort_order | Int |  |
| name_en | String |  |
| name_ar | String | optional |
| has_documents | Boolean |  |
| is_milestone_task | Boolean |  |
| counts_toward_milestone | Boolean |  |
| approval_levels | Int | optional |
| condition_rule | Json | optional |
| default_external_party | ExternalPartyType | optional |
| is_active | Boolean |  |
| version | Int |  |
| effective_from | DateTime |  |
| reason | String | optional |
| changed_by | String | optional |
| changed_at | DateTime |  |

### task_instances

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String |  |
| region_id | Int |  |
| task_def_id | String |  |
| state | TaskState |  |
| current_level | Int |  |
| levels_required | Int |  |
| ball_in_court_user_id | String | optional |
| ball_in_court_group_id | String | optional |
| ball_in_court_role_id | String | optional |
| external_party_id | String | optional |
| baseline_date | DateTime | optional |
| planned_date | DateTime | optional |
| planned_start | DateTime | optional |
| actual_start | DateTime | optional |
| actual_date | DateTime | optional |
| submitted_date | DateTime | optional |
| approved_date | DateTime | optional |
| values | Json | optional |
| sla_rule_id | String | optional |
| lock_reason | String | optional |
| is_na | Boolean |  |
| na_reason | String | optional |
| admin_override | Boolean |  |
| has_override_flag_in_kpi | Boolean |  |
| due_date | DateTime | optional |
| sla_start_date | DateTime | optional |
| sla_target_date | DateTime | optional |
| sla_end_date | DateTime | optional |
| sla_elapsed_wd | Int | optional |
| path_frozen_at | DateTime | optional |
| level_round | Int |  |
| level_opened_at | DateTime | optional |
| return_count | Int |  |
| last_return_note | String | optional |
| self_approval | Boolean |  |
| version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| custom | Json |  |

### task_level_actors

| Column | Type | Notes |
|---|---|---|
| task_id | String |  |
| level | Int |  |
| user_id | String |  |
| how | String |  |
| acted_at | DateTime |  |

### task_level_voters

| Column | Type | Notes |
|---|---|---|
| task_id | String |  |
| level | Int |  |
| round | Int |  |
| user_id | String |  |
| voted_at | DateTime | optional |

### task_predecessors

| Column | Type | Notes |
|---|---|---|
| task_def_id | String |  |
| predecessor_id | String |  |

### template_definitions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| template_id | String | unique |
| name | String |  |
| target_entity | String |  |
| is_master_format | Boolean |  |
| is_active | Boolean |  |
| kind | String |  |
| register_key | String | optional |
| stream_code | String | optional |
| name_ar | String | optional |
| module_key | String | optional |
| current_version | Int |  |
| match_keys | Json |  |
| custom_entity | String | optional |
| previous_ids | String[] |  |
| sort_order | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### template_parts

| Column | Type | Notes |
|---|---|---|
| template_id | String |  |
| register_key | String |  |
| sheet_name | String |  |
| sort_order | Int |  |

### template_task_fields

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| task_code | String |  |
| field_key | String |  |
| label | String |  |
| label_ar | String | optional |
| field_type | String |  |
| options | Json | optional |
| master_col | String | optional |
| read_only | Boolean |  |
| is_active | Boolean |  |
| scenarios | String[] |  |
| projection | String | optional |

### template_task_rules

| Column | Type | Notes |
|---|---|---|
| task_code | String | primary key |
| mode | String |  |
| reason | String | optional |

### template_versions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| template_def_id | String |  |
| version | Int |  |
| header_checksum | String |  |
| field_set_version | Int |  |
| columns | Json |  |
| storage_key | String | optional |
| is_current | Boolean |  |
| published_by | String | optional |
| published_at | DateTime |  |
| field_set_hash | String | optional |
| retired_at | DateTime | optional |
| reason | String | optional |

### user_recovery_codes

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| user_id | String |  |
| code_hash | String |  |
| created_at | DateTime |  |
| used_at | DateTime | optional |

### user_role_assignment_modules

| Column | Type | Notes |
|---|---|---|
| assignment_id | String |  |
| module_key | String |  |

### user_role_assignment_profiles

| Column | Type | Notes |
|---|---|---|
| assignment_id | String |  |
| profile_id | String |  |

### user_role_assignment_regions

| Column | Type | Notes |
|---|---|---|
| assignment_id | String |  |
| region_id | Int |  |

### user_role_assignments

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| user_id | String |  |
| role_id | String |  |
| permission_level | PermissionLevel |  |
| team | TeamKind |  |
| valid_from | DateTime |  |
| valid_to | DateTime | optional |
| all_regions | Boolean |  |
| all_modules | Boolean |  |
| is_primary | Boolean |  |
| assigned_by | String | optional |
| assigned_at | DateTime |  |

### user_sessions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| token_hash | String | unique |
| user_id | String |  |
| auth_method | AuthMethod |  |
| csrf_token | String |  |
| created_at | DateTime |  |
| last_activity_at | DateTime |  |
| expires_at | DateTime |  |
| stepup_at | DateTime | optional |
| ip | String | optional |
| user_agent | String | optional |
| current_screen | String | optional |
| revoked_at | DateTime | optional |
| revoked_by | String | optional |
| revoke_reason | String | optional |
| two_factor | Boolean |  |

### user_totp

| Column | Type | Notes |
|---|---|---|
| user_id | String | primary key |
| required | Boolean |  |
| secret_enc | String | optional |
| pending_secret_enc | String | optional |
| enrolled_at | DateTime | optional |
| last_step | BigInt | optional |
| failed_count | Int |  |
| last_success_at | DateTime | optional |
| set_by | String | optional |
| set_at | DateTime |  |
| enforced | Boolean |  |

### users

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| m365_object_id | String | unique, optional |
| email | String | unique |
| phone | String | unique, optional |
| manager_id | String | optional |
| department_id | String | optional |
| deleted_at | DateTime | optional |
| deleted_by | String | optional |
| delete_reason | String | optional |
| status_before_delete | UserStatus | optional |
| purged_at | DateTime | optional |
| purged_by | String | optional |
| purge_reason | String | optional |
| purged_identifiers | Json | optional |
| display_name | String |  |
| employee_id | String | unique, optional |
| status | UserStatus |  |
| locale | String |  |
| theme | String |  |
| ui_brand | String | optional |
| is_break_glass | Boolean |  |
| totp_secret_enc | String | optional |
| last_login_at | DateTime | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### vehicle_reservations

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| vehicle_entity_id | String |  |
| booking_entity_id | String |  |
| booking_record_id | String |  |
| period | Unsupported |  |
| state | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| released_at | DateTime | optional |

### warehouse_items

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| item_code | String | unique |
| item_group | String |  |
| name | String |  |
| unit | String | optional |
| serialised | Boolean |  |
| expiry_date | DateTime | optional |
| custom | Json |  |

### warehouse_serials

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| item_id | String |  |
| serial_no | String | unique |
| pl_invoice_no | String | optional |
| box_no | String | optional |
| dn_no | String | optional |
| rn_no | String | optional |
| site_id | String | optional |
| region_id | Int | optional |
| is_global | Boolean |  |
| dispatch_date | DateTime | optional |
| return_condition | String | optional |
| status | String | optional |
| installed | Boolean |  |
| custom | Json |  |

### warehouse_site_qty

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| site_id | String |  |
| region_id | Int |  |
| item_id | String |  |
| required | Decimal |  |
| dispatched | Decimal |  |
| installed | Decimal |  |

### watches

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| user_id | String |  |
| entity_type | String |  |
| entity_id | String |  |
| site_id | String | optional |
| register_key | String | optional |
| region_id | Int | optional |
| created_at | DateTime |  |

### weight_activities

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| weight_set_id | String |  |
| code | String |  |
| name | String |  |
| name_ar | String | optional |
| weight | Decimal |  |
| sort | Int |  |

### weight_items

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| activity_id | String |  |
| code | String |  |
| name | String |  |
| name_ar | String | optional |
| weight | Decimal |  |
| unit | String | optional |
| measure_rule | Json | optional |
| source | String | optional |
| sort | Int |  |

### weight_sets

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | WeightSetCode |  |
| version | Int |  |
| effective_from | DateTime |  |
| effective_to | DateTime | optional |
| status | WeightSetStatus |  |
| reason | String |  |
| changed_by | String |  |
| created_at | DateTime |  |
| published_at | DateTime | optional |

### work_calendars

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name | String |  |
| weekend_days | Int[] |  |
| is_default | Boolean |  |
| is_active | Boolean |  |
| version | Int |  |

### workflow_definitions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| version | Int | unique |
| status | WorkflowStatus |  |
| effective_from | DateTime |  |
| reason | String |  |
| changed_by | String | optional |
| created_at | DateTime |  |
| published_at | DateTime | optional |
| lock_mode | String |  |

### workflow_steps

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| task_id | String |  |
| level | Int |  |
| action | WorkflowAction |  |
| holder_user_id | String | optional |
| holder_group_id | String | optional |
| acted_by | String | optional |
| on_behalf_of | String | optional |
| claimed_by | String | optional |
| note | String | optional |
| admin_override | Boolean |  |
| override_reason | String | optional |
| stepup_verified | Boolean |  |
| batch_row_id | String | optional |
| before_state | TaskState | optional |
| after_state | TaskState | optional |
| self_approval | Boolean |  |
| created_at | DateTime |  |

### workflow_streams

| Column | Type | Notes |
|---|---|---|
| workflow_id | String |  |
| code | String |  |
| name_en | String |  |
| name_ar | String | optional |
| sort_order | Int |  |

### workflow_view_members

| Column | Type | Notes |
|---|---|---|
| workflow_id | String |  |
| view_code | String |  |
| member_kind | String |  |
| member_code | String |  |
| om_assigned | Boolean | optional |

### workflow_views

| Column | Type | Notes |
|---|---|---|
| workflow_id | String |  |
| code | String |  |
| name_en | String |  |
| name_ar | String | optional |
| sort_order | Int |  |

