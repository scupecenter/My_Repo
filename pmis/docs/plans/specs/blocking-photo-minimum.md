# Blocking photo minimum per document type (N-100)

Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

Scope: a per-document-type "blocking" option in Settings > Documents > Document types, off by default; when on, the task send is blocked until the required photos are complete; historical documents are exempt; no permission changes.

Design: the option is `photo_rules.blocks_send` next to `min_count` and `camera_only` (the same JSON the Document Library already saves and versions), so there is no migration and no table. The check runs in the workflow service before `wf_submit` (and before the lead's act-on-behalf submit), after the conditional slots are synced. A slot counts its current, not superseded, not withdrawn image files (the D6 rule). The slot's own version rules win over the type's, which is how earlier slots stay exempt; tasks flagged `historical_no_documents` are skipped. `TaskDetail.missing_for_submit` lists the gaps so the Send button explains itself.

Connections: Settings (Document types), Document Library versioning, task detail and bulk send, historical-load waiver. No right, grant, role or register change. Contract 0.15.875 (history line only).

Tests: unit tests of the rules (`apps/api/test/photo-missing.rules.test.ts`). The API integration path was not run locally (no API dependencies installed).
