# Entity relationship diagram

Generated from `apps/api/prisma/schema.prisma` by `tools/docs/gen-docs.py`. Do not edit by hand; run the script.

236 models. Each line reads "parent has many children"; `|o` marks an optional parent.

```mermaid
erDiagram
  ANNOUNCEMENTS ||--o{ ANNOUNCEMENT_RECIPIENTS : "announcement"
  ANNOUNCEMENTS ||--o{ ANNOUNCEMENT_TARGETS : "announcement"
  ANNOUNCEMENT_RECIPIENTS ||--o{ ANNOUNCEMENT_RESPONSES : "recipient"
  ATTACHMENTS ||--o{ ATTACHMENT_DOWNLOADS : "attachment"
  ATTACHMENT_PROFILES ||--o{ ATTACHMENTS : "profile"
  BASELINE_VERSIONS ||--o{ BASELINE_ENTRIES : "version"
  BASELINE_VERSIONS ||--o{ PMO_BASELINE_COSTS : "version"
  BASELINE_VERSIONS ||--o{ PMO_BASELINE_COST_MATCHES : "version"
  CLUSTERS |o--o{ SITES : "cluster"
  COMMENTS ||--o{ COMMENT_MENTIONS : "comment"
  CONTRACT_SCHEMAS ||--o{ CONTRACT_SCHEMA_VERSIONS : "schema"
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
  GIS_NETWORKS |o--o{ GIS_AI_DRAFTS : "network"
  GIS_NETWORKS |o--o{ GIS_FIELD_COLLECTIONS : "network"
  GIS_NETWORKS ||--o{ GIS_SITE_ASSIGNMENTS : "network"
  GROUPS |o--o{ DELEGATIONS : "target_group"
  GROUPS ||--o{ GROUP_MEMBERS : "group"
  IMPORT_BATCHES ||--o{ IMPORT_BATCH_ROWS : "batch"
  MASTER_COLUMNS |o--o{ TEMPLATE_TASK_FIELDS : "master_column"
  MASTER_RECONCILIATION_RUNS ||--o{ MASTER_RECONCILIATION_DIFFS : "run"
  MASTER_RECONCILIATION_RUNS ||--o{ MASTER_RECONCILIATION_ROWS : "run"
  MATRIX_CELLS ||--o{ MATRIX_CELL_ASSIGNEES : "cell"
  MESSAGES |o--o{ MESSAGE_ATTACHMENTS : "message"
  MESSAGE_THREADS |o--o{ MESSAGE_ATTACHMENTS : "thread"
  MESSAGE_THREADS ||--o{ MESSAGES : "thread"
  MESSAGE_THREADS ||--o{ MESSAGE_PARTICIPANTS : "thread"
  PERMISSION_PROFILES |o--o{ FIELD_PERMISSIONS : "profile"
  PERMISSION_PROFILES |o--o{ ROLES : "default_profile"
  PERMISSION_PROFILES ||--o{ PERMISSION_GRANTS : "profile"
  PERMISSION_PROFILES ||--o{ USER_ROLE_ASSIGNMENT_PROFILES : "profile"
  PMO_FINANCIAL_PERIODS |o--o{ PMO_BASELINE_COST_MATCHES : "period"
  PMO_METRIC_DEFINITIONS ||--o{ PMO_METRIC_VALUES : "definition"
  PMO_PORTFOLIOS ||--o{ PMO_PORTFOLIO_MEMBERS : "portfolio"
  PMO_PORTFOLIOS ||--o{ PMO_PORTFOLIO_PROJECTS : "portfolio"
  PMO_REBALANCE_RUNS ||--o{ PMO_REBALANCE_ITEMS : "run"
  PMO_SCENARIOS ||--o{ PMO_SCENARIO_REFS : "scenario"
  PMO_STRATEGIES ||--o{ PMO_REBALANCE_RUNS : "strategy"
  PMO_STRATEGIES ||--o{ PMO_STRATEGY_GOALS : "strategy"
  PMO_TERMINATIONS ||--o{ PMO_TERMINATION_STEPS : "termination"
  PORTFOLIOS ||--o{ PORTFOLIO_SITES : "portfolio"
  PORTFOLIOS ||--o{ PORTFOLIO_STATUS_UPDATES : "portfolio"
  PROJECTS |o--o{ SITES : "project"
  PROJECTS ||--o{ PMO_PORTFOLIO_PROJECTS : "project"
  PROJECTS ||--o{ PMO_REBALANCE_ITEMS : "project"
  PROJECTS ||--o{ PMO_TERMINATIONS : "project"
  PROJECTS ||--o{ PROJECT_MEMBERS : "project"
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
  ROLLOUT_PLANS ||--o{ ROLLOUT_PLAN_EVENTS : "plan"
  ROLLOUT_PLANS ||--o{ ROLLOUT_PLAN_LINES : "plan"
  SCORE_PROFILES ||--o{ SCORE_FACTORS : "profile"
  SCORE_PROFILES ||--o{ SCORE_HISTORY : "profile"
  SEARCH_CORPORA ||--o{ SEARCH_INDEX_ENTRIES : "corpus"
  SITES |o--o{ CHANGE_REQUESTS : "site"
  SITES |o--o{ WAREHOUSE_SERIALS : "site"
  SITES ||--o{ BASELINE_ENTRIES : "site"
  SITES ||--o{ DOCUMENT_SLOTS : "site"
  SITES ||--o{ PMO_BASELINE_COSTS : "site"
  SITES ||--o{ PMO_BASELINE_COST_MATCHES : "site"
  SITES ||--o{ PORTFOLIO_SITES : "site"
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
  USERS |o--o{ PORTFOLIO_SITES : "owner"
  USERS |o--o{ PROJECT_MEMBERS : "creator"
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
  USERS ||--o{ MESSAGE_ATTACHMENTS : "uploader"
  USERS ||--o{ MESSAGE_PARTICIPANTS : "user"
  USERS ||--o{ MESSAGE_THREADS : "creator"
  USERS ||--o{ PORTFOLIOS : "creator"
  USERS ||--o{ PORTFOLIOS : "owner"
  USERS ||--o{ PORTFOLIO_SITES : "adder"
  USERS ||--o{ PORTFOLIO_STATUS_UPDATES : "author"
  USERS ||--o{ PROJECT_MEMBERS : "user"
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

### assignment_readiness

| Column | Type | Notes |
|---|---|---|
| procurement_entity_id | String | primary key |
| readiness | String |  |
| ready_date | DateTime | optional |
| open_advances_after_close | Boolean |  |
| updated_at | DateTime |  |

### attachment_downloads

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| attachment_id | String |  |
| downloaded_by | String | optional |
| purpose | String | optional |
| created_at | DateTime |  |

### attachment_profiles

| Column | Type | Notes |
|---|---|---|
| key | String | primary key |
| label_en | String |  |
| label_ar | String |  |
| module | String |  |
| owner_types | String[] |  |
| mime_types | String[] |  |
| extensions | String[] |  |
| max_bytes | BigInt |  |
| require_virus_scan | Boolean |  |
| strip_exif | Boolean |  |
| retention_days | Int |  |
| download_audit | Boolean |  |
| enabled | Boolean |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### attachments

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| profile_key | String |  |
| owner_type | String |  |
| owner_id | String |  |
| region_id | Int | optional |
| storage_key | String | unique |
| original_name | String |  |
| mime_type | String |  |
| size_bytes | BigInt |  |
| sha256 | String | optional |
| status | String |  |
| scan_status | String |  |
| exif_stripped | Boolean |  |
| retention_until | DateTime | optional |
| download_count | Int |  |
| last_downloaded_at | DateTime | optional |
| last_downloaded_by | String | optional |
| created_by | String | optional |
| created_at | DateTime |  |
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
| cut_off_date | DateTime | optional |
| project_id | String | optional |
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

### contract_schema_versions

| Column | Type | Notes |
|---|---|---|
| key | String |  |
| version | Int |  |
| definition | Json |  |
| reason | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### contract_schemas

| Column | Type | Notes |
|---|---|---|
| key | String | primary key |
| title | String |  |
| version | Int |  |
| definition | Json |  |
| openapi_fragment | String |  |
| db_check_sql | String |  |
| enabled | Boolean |  |
| updated_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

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

### diagnostics_packages

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| package_ref | String | unique |
| manifest | Json |  |
| manifest_fingerprint | String |  |
| includes | Json |  |
| support_case_id | String | optional |
| created_by | String |  |
| created_at | DateTime |  |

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
| target_id | String | optional |
| target_key | String | optional |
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

### gis_ai_drafts

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| project_code | String |  |
| network_id | String | optional |
| site_id | String | optional |
| requested_by | String |  |
| prompt | String |  |
| draft | Json |  |
| state | String |  |
| decided_by | String | optional |
| decided_at | DateTime | optional |
| created_at | DateTime |  |

### gis_field_collections

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| client_id | String | unique |
| network_id | String | optional |
| site_id | String |  |
| task_id | String | optional |
| collector_id | String |  |
| kind | String |  |
| latitude | Decimal |  |
| longitude | Decimal |  |
| accuracy_m | Decimal | optional |
| distance_m | Decimal | optional |
| geofence_status | String |  |
| payload | Json |  |
| state | String |  |
| reviewed_by | String | optional |
| reviewed_at | DateTime | optional |
| review_note | String | optional |
| captured_at | DateTime |  |
| created_at | DateTime |  |

### gis_layers

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| kind | String |  |
| visible_default | Boolean |  |
| min_zoom | Int |  |
| max_zoom | Int |  |
| opacity | Decimal |  |
| color | String |  |
| sort_order | Int |  |
| settings | Json |  |
| is_active | Boolean |  |
| updated_at | DateTime |  |

### gis_networks

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| project_code | String |  |
| project_id | String | optional |
| code | String |  |
| name_en | String |  |
| name_ar | String | optional |
| kind | String |  |
| region_id | Int | optional |
| color | String |  |
| geometry | Json | optional |
| is_active | Boolean |  |
| sort_order | Int |  |
| row_version | Int |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### gis_site_assignments

| Column | Type | Notes |
|---|---|---|
| network_id | String |  |
| site_id | String |  |
| region_id | Int |  |
| role | String |  |
| assigned_by | String | optional |
| assigned_at | DateTime |  |

### group_members

| Column | Type | Notes |
|---|---|---|
| group_id | String |  |
| user_id | String |  |
| added_at | DateTime |  |
| ends_on | DateTime | optional |

### groups

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| name | String | unique |
| description | String | optional |
| is_system_admins | Boolean |  |
| is_active | Boolean |  |
| created_at | DateTime |  |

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

### installation

| Column | Type | Notes |
|---|---|---|
| id | Int | primary key |
| installed_version | String |  |
| installed_at | DateTime |  |
| setup_completed_at | DateTime | optional |
| default_sla_plan | String |  |
| updated_at | DateTime |  |

### installation_audit_exports

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| since | DateTime |  |
| until | DateTime |  |
| format | String |  |
| first_id | BigInt |  |
| last_id | BigInt |  |
| row_count | Int |  |
| sha256 | String |  |
| exported_at | DateTime |  |
| exported_by | String | optional |

### installation_audit_seals

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| sealed_from | DateTime |  |
| sealed_to | DateTime |  |
| first_id | BigInt |  |
| last_id | BigInt |  |
| row_count | Int |  |
| sha256 | String |  |
| sealed_at | DateTime |  |
| sealed_by | String | optional |

### installation_backups

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| kind | String |  |
| location | String |  |
| size_bytes | BigInt | optional |
| checksum | String | optional |
| status | String |  |
| started_at | DateTime |  |
| finished_at | DateTime | optional |
| recorded_at | DateTime |  |
| recorded_by | String | optional |

### installation_licenses

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| key_fingerprint | String | unique |
| issued_to | String |  |
| issued_at | DateTime |  |
| expires_at | DateTime | optional |
| status | String |  |
| activated_at | DateTime |  |
| activated_by | String | optional |
| revoked_at | DateTime | optional |
| revoke_reason | String | optional |
| seat_limit | Int | optional |
| modules | Json |  |
| edition | String | optional |
| activation_mode | String |  |
| offline_request_fingerprint | String | optional |
| offline_response_fingerprint | String | optional |
| grace_days | Int |  |
| license_id | String | optional |
| signed_payload | Json | optional |
| signature_fingerprint | String | optional |
| signing_key_fingerprint | String | optional |
| verified_at | DateTime | optional |

### installation_restores

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| backup_id | String |  |
| kind | String |  |
| status | String |  |
| requested_at | DateTime |  |
| finished_at | DateTime | optional |
| note | String | optional |
| requested_by | String | optional |

### installation_setup_steps

| Column | Type | Notes |
|---|---|---|
| step | String | primary key |
| status | String |  |
| choice | String | optional |
| detail | String | optional |
| updated_at | DateTime |  |
| updated_by | String | optional |

### installer_runs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| kind | String |  |
| from_version | String |  |
| to_version | String |  |
| status | String |  |
| backup_ref | String | optional |
| reason | String |  |
| recorded_at | DateTime |  |
| recorded_by | String | optional |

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

### label_catalogue

| Column | Type | Notes |
|---|---|---|
| key | String | primary key |
| namespace | String |  |
| en | String |  |
| ar | String |  |
| source | String |  |
| description | String | optional |
| version | Int |  |
| enabled | Boolean |  |
| updated_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### label_drafts

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| label_key | String |  |
| draft_ar | String |  |
| status | String |  |
| source | String |  |
| created_by | String | optional |
| reviewed_by | String | optional |
| review_reason | String | optional |
| created_at | DateTime |  |
| reviewed_at | DateTime | optional |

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
| sham_value | String | optional |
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

### message_attachments

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| thread_id | String | optional |
| message_id | String | optional |
| uploaded_by | String |  |
| storage_key | String |  |
| original_name | String |  |
| mime_type | String |  |
| ext | String |  |
| size_bytes | Int |  |
| sha256 | String |  |
| created_at | DateTime |  |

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
| mention_user_ids | String[] |  |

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

### offline_packages

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| package_ref | String |  |
| kind | String |  |
| from_version | String | optional |
| to_version | String |  |
| manifest | Json |  |
| manifest_fingerprint | String |  |
| signature_fingerprint | String | optional |
| signing_key_fingerprint | String | optional |
| compatibility | Json |  |
| status | String |  |
| verified_at | DateTime | optional |
| applied_at | DateTime | optional |
| version | Int |  |
| created_by | String |  |
| created_at | DateTime |  |
| updated_by | String |  |
| updated_at | DateTime |  |
| removed_at | DateTime | optional |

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

### pmo_ai_assist_calls

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| ask_call_id | String | optional |
| feature | String |  |
| prompt_ref | String |  |
| basis | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_ai_forecasts

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| project_id | String | optional |
| forecast_kind | String |  |
| horizon_date | DateTime |  |
| predicted_value | Decimal | optional |
| confidence_pct | Int |  |
| basis | String |  |
| method | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_ai_next_actions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| project_id | String | optional |
| action | String |  |
| priority | String |  |
| rationale | String |  |
| status | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_audit_package_items

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| package_id | String |  |
| evidence_kind | String |  |
| ref_id | String |  |
| detail | Json |  |
| created_at | DateTime |  |

### pmo_audit_packages

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| kind | String |  |
| status | String |  |
| period_start | DateTime |  |
| period_end | DateTime |  |
| evidence_jsonb | Json |  |
| retention_basis | String |  |
| sealed_by | String | optional |
| sealed_at | DateTime | optional |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_baseline_cost_matches

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| version_id | String |  |
| site_id | String |  |
| region_id | Int |  |
| currency | String |  |
| planned_cost | Decimal |  |
| actual_invoices | Decimal |  |
| actual_labour | Decimal | optional |
| labour_hours | Decimal |  |
| labour_cost_complete | Boolean |  |
| actual_cost | Decimal | optional |
| variance | Decimal | optional |
| period_id | String | optional |
| computed_at | DateTime |  |

### pmo_baseline_costs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| version_id | String |  |
| site_id | String |  |
| region_id | Int |  |
| currency | String |  |
| planned_cost | Decimal |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### pmo_benefit_goal_links

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| benefit_id | String |  |
| goal_id | String |  |
| measurement_source | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_capacity_heatmaps

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| ref_date | DateTime |  |
| bucket_jsonb | Json |  |
| basis | String |  |
| computed_by | String | optional |
| computed_at | DateTime |  |

### pmo_ccb_members

| Column | Type | Notes |
|---|---|---|
| board_id | String |  |
| user_id | String |  |
| role | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_change_control_boards

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| status | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_change_decisions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| change_id | String |  |
| decision | String |  |
| decided_by | String | optional |
| reason | String |  |
| decided_at | DateTime |  |

### pmo_change_requests

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| board_id | String |  |
| portfolio_id | String |  |
| programme_id | String | optional |
| project_id | String | optional |
| gate_code | String | optional |
| baseline_version_id | String | optional |
| title | String |  |
| kind | String |  |
| description | String |  |
| impact_jsonb | Json |  |
| status | String |  |
| requested_by | String | optional |
| decided_by | String | optional |
| decided_at | DateTime | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_communication_items

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| plan_id | String |  |
| audience | String |  |
| channel | String |  |
| cadence | String |  |
| report_ref | String | optional |
| next_due | DateTime | optional |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_communication_plans

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| name_en | String |  |
| name_ar | String | optional |
| status | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_connectors

| Column | Type | Notes |
|---|---|---|
| key | String | primary key |
| kind | String |  |
| display_name_en | String |  |
| display_name_ar | String |  |
| source_pr | Int | optional |
| source_ref | String | optional |
| probe_kind | String |  |
| probe_name | String | optional |
| state | String |  |
| health | String |  |
| error_code | String | optional |
| error_message | String | optional |
| error_since | DateTime | optional |
| last_seen_at | DateTime | optional |
| sort_order | Int |  |
| updated_at | DateTime |  |
| updated_by | String | optional |

### pmo_demand_project_queue

| Column | Type | Notes |
|---|---|---|
| demand_id | String | primary key |
| status | String |  |
| attempts | Int |  |
| last_error | String | optional |
| queued_at | DateTime |  |
| processed_at | DateTime | optional |

### pmo_demand_projects

| Column | Type | Notes |
|---|---|---|
| demand_id | String | primary key |
| project_id | String | unique |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_dependency_impacts

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| dependency_id | String |  |
| impacted_project_id | String |  |
| impact_kind | String |  |
| depth | Int |  |
| note | String |  |
| computed_by | String | optional |
| computed_at | DateTime |  |

### pmo_financial_periods

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| label | String |  |
| start_date | DateTime |  |
| end_date | DateTime |  |
| currency | String |  |
| status | String |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### pmo_gate_decision_deliveries

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| decision_id | String |  |
| recipient_id | String |  |
| kind | String |  |
| dedupe_key | String |  |
| execution_state | String |  |
| note | String | optional |
| delivered_at | DateTime |  |

### pmo_gate_due_dates

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| gate_key | String |  |
| subject_kind | String |  |
| subject_id | String |  |
| due_date | DateTime |  |
| status | String |  |
| created_by | String |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### pmo_gate_evidence

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| gate_code | String |  |
| site_id | String | optional |
| project_id | String | optional |
| document_file_id | String |  |
| kind | String |  |
| added_by | String | optional |
| added_at | DateTime |  |

### pmo_gate_execution_queue

| Column | Type | Notes |
|---|---|---|
| decision_id | String | primary key |
| subject_kind | String |  |
| subject_id | String |  |
| requested_action | String |  |
| state | String |  |
| requested_by | String | optional |
| requested_at | DateTime |  |
| executed_by | String | optional |
| executed_at | DateTime | optional |
| execution_note | String | optional |

### pmo_lesson_suggestions

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| lesson_id | String |  |
| project_id | String |  |
| suggestion | String |  |
| status | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_lessons

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| project_id | String | optional |
| source_kind | String |  |
| source_ref | String |  |
| title | String |  |
| body | String |  |
| category | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_metric_definitions

| Column | Type | Notes |
|---|---|---|
| key | String | primary key |
| name_en | String |  |
| name_ar | String | optional |
| formula | String |  |
| unit | String |  |
| scope | String |  |
| recomputable | Boolean |  |
| dependency | String | optional |
| created_at | DateTime |  |

### pmo_metric_values

| Column | Type | Notes |
|---|---|---|
| scope_key | String |  |
| metric_key | String |  |
| ref_date | DateTime |  |
| value | Decimal |  |
| inputs_hash | String |  |
| computed_at | DateTime |  |
| computed_by | String | optional |

### pmo_monte_carlo_inputs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| run_id | String |  |
| project_id | String |  |
| optimistic_days | Decimal |  |
| likely_days | Decimal |  |
| pessimistic_days | Decimal |  |
| cost_low | Decimal |  |
| cost_likely | Decimal |  |
| cost_high | Decimal |  |
| correlation_group | String |  |
| actuals_jsonb | Json |  |
| source | String |  |

### pmo_monte_carlo_results

| Column | Type | Notes |
|---|---|---|
| run_id | String | primary key |
| p50_finish_days | Decimal |  |
| p80_finish_days | Decimal |  |
| p95_finish_days | Decimal |  |
| p50_cost | Decimal |  |
| p80_cost | Decimal |  |
| p95_cost | Decimal |  |
| finish_date_p80 | DateTime | optional |
| basis | String |  |
| stored_by | String | optional |
| stored_at | DateTime |  |

### pmo_monte_carlo_runs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| status | String |  |
| iterations | Int |  |
| confidence_pct | Int |  |
| seed | BigInt |  |
| correlation | Json |  |
| feed_basis | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_optimization_runs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| scenario_id | String |  |
| method | String |  |
| budget_cap | Decimal | optional |
| status | String |  |
| result_jsonb | Json |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_person_rates

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| person_id | String | unique |
| hourly_rate | Decimal |  |
| currency | String |  |
| updated_at | DateTime |  |

### pmo_portal_grants

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| user_id | String |  |
| role | String |  |
| scope_jsonb | Json |  |
| expires_at | DateTime | optional |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_portfolio_change_log

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| change_id | String | optional |
| action | String |  |
| actor_id | String | optional |
| detail | Json |  |
| at | DateTime |  |

### pmo_portfolio_members

| Column | Type | Notes |
|---|---|---|
| portfolio_id | String |  |
| user_id | String |  |
| level | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_portfolio_projects

| Column | Type | Notes |
|---|---|---|
| portfolio_id | String |  |
| project_id | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_portfolio_reviews

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String | optional |
| cycle_key | String | unique |
| period_start | DateTime |  |
| period_end | DateTime |  |
| due_date | DateTime |  |
| status | String |  |
| scope | Json |  |
| outcome | String | optional |
| rationale | String | optional |
| conditions | String | optional |
| decided_by | String | optional |
| decided_at | DateTime | optional |
| escalated_at | DateTime | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### pmo_portfolio_scenarios

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| name_en | String |  |
| name_ar | String | optional |
| status | String |  |
| what_if_scenario_id | String | optional |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_portfolios

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| is_default | Boolean |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_programme_projects

| Column | Type | Notes |
|---|---|---|
| programme_id | String |  |
| project_id | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_programmes

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| manager_id | String | optional |
| sponsor_id | String | optional |
| benefits_owner_id | String | optional |
| description_en | String | optional |
| description_ar | String | optional |
| planned_start | DateTime | optional |
| planned_end | DateTime | optional |
| budget_amount | Decimal | optional |
| budget_currency | String | optional |
| status | String |  |
| lifecycle_stage | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_project_dependencies

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| source_project_id | String |  |
| target_project_id | String |  |
| link_type | String |  |
| lag_days | Int |  |
| status | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_rebalance_items

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| run_id | String |  |
| project_id | String |  |
| action | String |  |
| reason | String |  |
| created_at | DateTime |  |

### pmo_rebalance_runs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| strategy_id | String |  |
| status | String |  |
| decided_by | String | optional |
| reason | String |  |
| created_at | DateTime |  |

### pmo_reconciliation_runs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| run_date | DateTime |  |
| entries_total | Int |  |
| matched_total | Int |  |
| unmatched_total | Int |  |
| overrun_checked | Boolean |  |
| overrun_reason | String | optional |
| result | Json |  |
| run_by | String | optional |
| created_at | DateTime |  |

### pmo_report_runs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| schedule_id | String | optional |
| owner_id | String |  |
| report_key | String |  |
| scope | Json |  |
| status | String |  |
| result | Json | optional |
| error | String | optional |
| idempotency_key | String | unique |
| started_at | DateTime |  |
| finished_at | DateTime | optional |

### pmo_resource_forecasts

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| horizon_weeks | Int |  |
| forecast_jsonb | Json |  |
| basis | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_roadmap_items

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| project_id | String | optional |
| milestone | String |  |
| planned_date | DateTime |  |
| kind | String |  |
| sort_order | Int |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_roadmap_moves

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| scenario_id | String |  |
| roadmap_item_id | String |  |
| new_date | DateTime |  |
| reason | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_roadmap_scenarios

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| name_en | String |  |
| status | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_scenario_projects

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| scenario_id | String |  |
| project_id | String |  |
| funded | Boolean |  |
| funding_amount | Decimal |  |
| value_score | Decimal |  |
| note | String | optional |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_scenario_refs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| scenario_id | String |  |
| source_kind | String |  |
| source_id | String |  |
| created_at | DateTime |  |

### pmo_scenarios

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| kind | String |  |
| label | String |  |
| status | String |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### pmo_settlements

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| allocation_id | String | unique |
| site_id | String |  |
| status | String |  |
| amount | Decimal | optional |
| currency | String |  |
| settled_at | DateTime | optional |
| settled_by | String | optional |
| void_reason | String | optional |
| version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### pmo_stakeholders

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| project_id | String | optional |
| name | String |  |
| role | String |  |
| influence | Int |  |
| interest | Int |  |
| contact_note | String | optional |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_strategies

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| horizon | String | optional |
| status | String |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### pmo_strategy_goals

| Column | Type | Notes |
|---|---|---|
| strategy_id | String |  |
| goal_id | String |  |
| created_by | String | optional |
| created_at | DateTime |  |

### pmo_termination_steps

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| termination_id | String |  |
| step | String |  |
| status | String |  |
| dependency | String | optional |
| carrier_pr | Int | optional |
| detail | Json |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### pmo_terminations

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| project_id | String |  |
| decision | String |  |
| status | String |  |
| decided_by | String | optional |
| reason | String |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### pmo_tick_runs

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| tick_code | String |  |
| started_at | DateTime |  |
| finished_at | DateTime | optional |
| status | String |  |
| result | Json | optional |
| error | String | optional |
| run_by | String | optional |
| created_at | DateTime |  |

### pmo_ticks

| Column | Type | Notes |
|---|---|---|
| code | String | primary key |
| name_en | String |  |
| name_ar | String |  |
| enabled | Boolean |  |
| schedule | String |  |
| last_run_at | DateTime | optional |
| last_result | Json | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### pmo_wiring_checks

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| checked_at | DateTime |  |
| checked_by | String | optional |
| kind | String |  |
| item_key | String |  |
| status | String |  |
| detail | String | optional |
| evidence | String | optional |

### portfolio_sites

| Column | Type | Notes |
|---|---|---|
| portfolio_id | String |  |
| site_id | String |  |
| priority | String |  |
| owner_id | String | optional |
| added_by | String |  |
| added_at | DateTime |  |

### portfolio_status_updates

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| portfolio_id | String |  |
| week_start | DateTime |  |
| health | String |  |
| summary | String |  |
| author_id | String |  |
| version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### portfolios

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| grouping_kind | String |  |
| name | String |  |
| description | String | optional |
| owner_id | String |  |
| created_by | String |  |
| version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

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

### project_members

| Column | Type | Notes |
|---|---|---|
| project_id | String |  |
| user_id | String |  |
| is_default | Boolean |  |
| created_at | DateTime |  |
| created_by | String | optional |

### projects

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| code | String | unique |
| name_en | String |  |
| name_ar | String | optional |
| is_active | Boolean |  |
| status | String |  |
| project_type | String |  |
| region_id | Int | optional |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |
| row_version | Int |  |

### protection_events

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| kind | String |  |
| detail | String |  |
| fingerprint_prefix | String | optional |
| actor_id | String | optional |
| created_at | DateTime |  |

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

### rollout_plan_events

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| plan_id | String |  |
| event_kind | String |  |
| occurrence_key | String | unique |
| payload | Json |  |
| notified_at | DateTime | optional |
| created_by | String | optional |
| created_at | DateTime |  |

### rollout_plan_lines

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| plan_id | String |  |
| line_no | Int |  |
| site_id | String | optional |
| site_code | String |  |
| activity_code | String |  |
| activity_name_en | String | optional |
| activity_name_ar | String | optional |
| wbs_code | String | optional |
| parent_wbs_code | String | optional |
| milestone_code | String | optional |
| plc_stage_code | String | optional |
| planned_start | DateTime | optional |
| planned_finish | DateTime | optional |
| duration_days | Int |  |
| effort_days | Int |  |
| skill_code | String | optional |
| sequence_no | Int | optional |
| predecessor_activity_codes | Json |  |
| resource_refs | Json |  |
| material_refs | Json |  |
| quality_refs | Json |  |
| safety_refs | Json |  |
| contractor_id | String | optional |
| assignee_user_id | String | optional |
| match_status | String |  |
| diff_action | String |  |
| errors | Json |  |
| generated_task_id | String | optional |
| generated_wbs_node_id | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### rollout_plans

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| project_id | String |  |
| code | String |  |
| name_en | String |  |
| name_ar | String | optional |
| version_no | Int |  |
| status | String |  |
| source_kind | String |  |
| source_name | String | optional |
| source_hash | String | optional |
| document_id | String | optional |
| idempotency_key | String | unique |
| diff | Json |  |
| summary | Json |  |
| ai_rationale | Json | optional |
| created_by | String |  |
| approved_by | String | optional |
| approved_at | DateTime | optional |
| applied_by | String | optional |
| applied_at | DateTime | optional |
| row_version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### rollout_setting_overrides

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| scope_kind | String |  |
| scope_id | String | optional |
| site_type | String | optional |
| settings | Json |  |
| reason | String |  |
| updated_by | String |  |
| row_version | Int |  |
| created_at | DateTime |  |
| updated_at | DateTime |  |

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

### score_factors

| Column | Type | Notes |
|---|---|---|
| profile_key | String |  |
| code | String |  |
| label_en | String |  |
| label_ar | String |  |
| measure_key | String |  |
| weight | Decimal |  |
| good | Decimal |  |
| bad | Decimal |  |
| min_sample | Int |  |
| enabled | Boolean |  |

### score_history

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| profile_key | String |  |
| subject_type | String |  |
| subject_id | String |  |
| region_id | Int | optional |
| total | Decimal | optional |
| band | String | optional |
| rag | String | optional |
| coverage_pct | Decimal |  |
| factors | Json |  |
| evaluated_by | String | optional |
| created_at | DateTime |  |

### score_profiles

| Column | Type | Notes |
|---|---|---|
| key | String | primary key |
| label_en | String |  |
| label_ar | String |  |
| module | String |  |
| bands | Json |  |
| enabled | Boolean |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### search_corpora

| Column | Type | Notes |
|---|---|---|
| key | String | primary key |
| label_en | String |  |
| label_ar | String |  |
| module | String |  |
| scope_kind | String |  |
| owner_package | String |  |
| consumer_state | String |  |
| weight | Int |  |
| enabled | Boolean |  |
| created_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

### search_index_entries

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| corpus_key | String |  |
| entity_id | String |  |
| title | String |  |
| subtitle | String | optional |
| href | String |  |
| region_id | Int | optional |
| body | String |  |
| norm_text | String |  |
| tsv | Unsupported |  |
| updated_by | String | optional |
| created_at | DateTime |  |
| updated_at | DateTime |  |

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
| project_id | String | optional |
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

### support_case_events

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| case_id | String |  |
| status | String |  |
| note | String | optional |
| at | DateTime |  |
| by | String | optional |

### support_cases

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| title | String |  |
| severity | String |  |
| status | String |  |
| description | String | optional |
| response_due_at | DateTime |  |
| resolution_due_at | DateTime |  |
| opened_at | DateTime |  |
| opened_by | String | optional |
| resolved_at | DateTime | optional |
| breached | Boolean |  |
| vendor_ticket_ref | String | optional |
| escalated_at | DateTime | optional |
| diagnostics_ref | String | optional |

### support_sla_policies

| Column | Type | Notes |
|---|---|---|
| plan | String | primary key |
| response_hours_critical | Int |  |
| response_hours_high | Int |  |
| response_hours_medium | Int |  |
| response_hours_low | Int |  |
| resolution_hours_critical | Int |  |
| resolution_hours_high | Int |  |
| resolution_hours_medium | Int |  |
| resolution_hours_low | Int |  |
| business_hours | String |  |
| channels | Json |  |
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

### vendor_support_contracts

| Column | Type | Notes |
|---|---|---|
| id | String | primary key |
| contract_ref | String |  |
| vendor_name | String |  |
| plan | String |  |
| support_email | String | optional |
| support_phone | String | optional |
| support_hours | String | optional |
| starts_at | DateTime | optional |
| expires_at | DateTime | optional |
| included_modules | Json |  |
| status | String |  |
| version | Int |  |
| created_by | String |  |
| created_at | DateTime |  |
| updated_by | String |  |
| updated_at | DateTime |  |
| removed_at | DateTime | optional |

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

