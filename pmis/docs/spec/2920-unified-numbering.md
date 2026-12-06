# feat(numbering): one numbering service for documents, Site IDs and record codes (ENG-20, 2920, 0.15.2920)

Status: BUILT locally, draft PR. Product: Telecom Site Delivery Workspace.

What it adds
- Setting `numbering.module` = `{"version": 0, "enabled": false}`, a guarded key like every guarded key; only `admin_set_numbering_module` writes it (System Admin, a reason, a step-up, If-Match, audit). **Off by default; while OFF every numbering path behaves exactly as before**: warehouse and form documents number over `doc_next_number`, a Site ID and a record code are typed by hand.
- The service is the existing `doc_sequences` store, widened: `record_type` gains `site` (Site IDs), `record` (register record codes) and `transmittal` (the coming transmittals). A unified kind may be global (`region_id` null) or regional. Patterns, resets, counters and the issued-number registry (`doc_number_issues`) are the existing ones; existing formats carry over unchanged. No new table.
- Doors: `numbering_module_json`, `numbering_json`, `numbering_issue` (mint one number, kind-aware collision probes: warehouse `doc_no`, `sites.site_code` + open `site_drafts`, register `record_code`), `numbering_issue_site_code`, `numbering_core` (the shared head+suffix arithmetic, byte-identical with the register auto_number of 0955: `head || lpad(greatest(max+1, start), pad, '0')`, `lpad` truncation replicated). `admin_save_doc_sequence` is re-emitted with the widened kind list; it also gains `sup_dn`, which the 0067 table check allowed but the 0053 door list rejected.
- Lock rule published for every consumer: `pg_advisory_xact_lock(hashtext('numbering:' || scope))`; scope `seq:` + sequence key inside `numbering_issue`, `reg:` + register + code for the register auto_number.
- Site consumption: `site_draft_create` and `site_draft_save` are patched in place (unique anchors, same owner, grants preserved). With the module ON and the Site ID left empty, the door mints one from the active global `site` sequence before validating; with no active sequence the validator asks for a typed Site ID exactly as before.
- API: `GET /number-sequences/module`, `PUT /number-sequences/module`; the create operation of `/number-sequences` accepts `sup_dn`, `site`, `record` and `transmittal`. Settings > Documents > Numbering shows the switch above the sequences (EN/AR), edited with a reason and If-Match.
- The register auto_number (`reg_autonum_next`, 0955) delegates onto `numbering_core` and the shared lock in the stacked migration 2945 (separate PR, old-vs-new SQL equality test); its head computation (`prefix`, optional year, `current_date`) stays for byte-identity. Transmittals consume `numbering_issue` when built.

Choices
- Default OFF: turning the service on is a deliberate, audited System Admin action; nothing changes while off.
- Reuse, never duplicate: the existing sequences, counters, registry, pattern language and admin door are the service. The only new arithmetic is `numbering_core`, extracted so the register auto_number and the sequence issuer share one implementation.
- `numbering_issue` is internal: owned by `pmis_definer`, not granted to `pmis_app`; consumers reach it through their own doors (the site doors today, transmittal doors later). No new permission key, no grant widening.
- A unified-kind sequence may be regional: the existing per-region machinery (region code token, one active sequence per type and region) covers regional Site IDs without new rules.
- The module switch itself is System Admin only (not a `settings.edit` delegate): it changes how identifiers are born across modules.

Out of scope
- The transmittals themselves (they consume `numbering_issue` when their feature is built).
- Migrating historical typed numbers into `doc_number_issues` (issued numbers never change; the registry tracks what the service issues from now on).
