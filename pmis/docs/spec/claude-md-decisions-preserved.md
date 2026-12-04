# Decisions preserved from the removed `pmis/CLAUDE.md`

Status: preserved text, nothing changed. `pmis/CLAUDE.md` was removed from main in #2885 (history: `git show 70b9fe049^:pmis/CLAUDE.md`). A line-by-line overlap check against everything that is on main now found the lines below have no equal home in the docs or code, so their exact text is kept here. Each item names its line number in the last version of CLAUDE.md. The text is quoted from history, not rewritten.

Items: 95 lines.

Where a line was found on main under other words, the mapping file `docs/spec/claude-md-line-map.csv` names the file. Lines listed here map to this file.

---

<!-- CLAUDE.md line 7 -->
All paths below are relative to `pmis/` unless marked as repository root. The previous standalone dashboard is kept read-only in `docs/reference/legacy-dashboard/` as the reference for dashboard KPIs (P3) and the pipeline style: do not modify it.
<!-- CLAUDE.md line 10 -->
1. `docs/reference/GSDN_Workspace_Blueprint_v1.1.html`: the functional blueprint (sections 03, 06, 14, 17, 21).
<!-- CLAUDE.md line 11 -->
2. `docs/reference/GSDN_Rebuild_Decisions.md`: decisions D1–D88 that define the Master logic.
<!-- CLAUDE.md line 13 -->
4. `docs/spec/` (written by domain-analyst) and `contracts/openapi.yaml` (owned by tech-lead).
<!-- CLAUDE.md line 21 -->
- Regions: configured as master data (seeded by the database seed, editable in Settings). Documents do not list their names or count.
<!-- CLAUDE.md line 26 -->
- Login uses a local Workspace account now (ADR 0012) and the company Microsoft 365 account (Entra ID SSO) once IT registers the app. Each user is linked to a 4-digit employee ID.
<!-- CLAUDE.md line 28 -->
- **Local sign-in is built now; M365 comes later beside it (owner decision 2026-10-28, ADR 0012, replaces "deferred").** A System Admin (or a delegate) creates the account in Users & Roles with a temporary password, returned once; the user must change it at the first sign-in. The one sign-in box takes the employee ID, email or phone, plus the password. Every failure gives the same message; 5 failures lock the account for 15 minutes. **Two-factor (TOTP) for local accounts (owner decision 2026-11-02):** a code from an authenticator app (RFC 6238, 6 digits) after the password, and again at step-up. A System Admin (or a delegate granted it) turns 2FA on or off for a user, with a reason and their own step-up, never for their own account. **Self-service (owner decision 2026-11-02, ADR 0014 amendment 2):** any local user may turn 2FA on themselves from "My profile" (a full signed-in session plus a fresh password step-up; no admin enrolment code), and may turn it off with their password plus a TOTP or recovery code, **unless an admin enforced it**: turning 2FA on as an admin marks it "enforced by admin", and the admin can also mark or unmark it (reason, step-up, audited); while enforced, self-disable is refused (403 `two_factor_enforced`). A user whose 2FA is on but not yet set up must enrol (QR code) at the next sign-in before doing anything else, and gets one-time recovery codes. **A password alone can never enrol a phone (owner decision 2026-11-02):** turning 2FA on or resetting it gives the admin a one-time enrolment code (8 characters, XXXX-XXXX, shown once, valid 72 hours by default, setting `two_factor.enrol_code_hours`) that the admin hands to the user in person or by phone; the user enters it before the QR code is shown, a wrong code counts toward the same 15-minute lock as a wrong TOTP code, it works once, and the admin can issue a new one (reason and step-up, audited). The admin can reset a user's 2FA (lost phone), which forces a new enrolment with a new code. The secret is encrypted at rest; every change is audited and shown as a badge on Users & Roles. When M365 is added both methods stay: M365 is the main one, and the admin can turn local sign-in off per user or for everyone. The first System Admin is created by the installer on the server.
<!-- CLAUDE.md line 29 -->
- **My profile (owner decision 2026-11-02, migration 0044; owner decisions 2026-11-04, migration 0058).** Each user edits their own display name, language and theme (audited with before/after); employee ID, email, status, roles, team, regions, department and manager stay admin-owned. **Changing the email is a request**: the user submits the new email with their password, it waits as pending, and a System Admin or a delegate holding `users.edit` for all regions approves or rejects it with a reason (never their own); only an approval changes the login email, uniqueness is checked, admins and the user are told in the inbox, and the user may cancel while pending. **The new address is verified first (Q158):** a one-time code is mailed to it and the user enters it in the profile; without it the admin may approve only after recording the documented identity check. The old and the new address are told by mail, without sensitive data. **Changing the phone is also a request (D156), because the phone is a sign-in identifier:** the same rules as the email (password, one pending request per user, uniqueness checked, decided by a System Admin or an all-regions `users.edit` delegate, never their own, audited, the user is told, cancel while pending); the phone is no longer self-edited. The password change from the profile needs the current password, follows the same policy and lock as sign-in, ends the other sessions and is for local accounts only (an M365 user sees a note). **An approved email change ends all of the user's sessions** (the email is a sign-in identifier; a phone change keeps them; technical decision Q303, migration 0066). **Turning two-factor off (Q161)**, by the user or by an admin, ends the user's other sessions (all of them for an admin "off"), deletes the recovery codes and sends a security notice.
<!-- CLAUDE.md line 30 -->
- **Two approval levels, fixed rule (owner decision 2026-11-01).** Every task, register record and Dismantle part has exactly two levels: **L1 = Data Entry** (enters the data and submits) and **L2 = Data Reviewer & Approver** (reviews and approves; the decision is final; a rejection returns to L1 with a mandatory note). There are no other levels and the number of levels is not configurable. Who holds L1 and L2 is chosen in Roles & Responsibilities and the Responsibility Matrix. **A person (or role or group) can be granted L1 only, L2 only, or both L1 and L2 together** — an explicit option in Roles & Responsibilities; when the same person holds both, their submission is the final approval under the self-approval rule (B5: step-up, flagged in KPIs and the audit log, shown in advance on the matrix screen). **Exception (owner decision D230b, 2026-11-04): QC snags have no self-approval** — whoever raised, found or fixed a snag can never approve its closure or decide its evidence (403 `self_approval_forbidden`, migration 0056).
<!-- CLAUDE.md line 31 -->
- **The model is two levels, as built.** Older notes, the first Blueprint and some code comments mention "Entry, Review, Approve" or three levels; they are superseded (CHANGELOG 79; migrations 0032, 0035, 0050, 0054; contract 0.6.1 fixes `approval_levels` at 2). Do not add a third level.
<!-- CLAUDE.md line 37 -->
- Rejection of a self-approval (decision B6, adapted): when one person holds L1 and L2, a later reopening or rejection by an admin returns the task to that person at L1 with the note; resubmission is again a self-approval and is logged again.
<!-- CLAUDE.md line 38 -->
- Batch uploads can be approved row by row or all at once. **System Admin "approve all as is" (owner decision 2026-11-12, migration 0087):** a System Admin can approve every open row of a task-stream upload batch in one call, whoever holds L2 (reason and step-up, audited per row). Rows that lack an actual date, a document or another required value are approved with what they have and flagged "incomplete" and "admin override" (excluded or flagged in KPIs like other overrides); the gaps stay visible through `site_data_gaps`. Uploaders keep the normal path.
<!-- CLAUDE.md line 39 -->
- **Staff absence and reassignment (decision B12b).** Nothing moves automatically when someone is absent. The assigned person stays on the task until their Team Lead (or anyone with the `reassign` grant for that module and region, or a System Admin) decides. The lead has three choices per task, per site, or for all of the person's open tasks:
<!-- CLAUDE.md line 40 -->
  1. keep the person on it;
<!-- CLAUDE.md line 41 -->
  2. reassign it to another eligible person (a task-level holder change; the Responsibility Matrix itself is not changed);
<!-- CLAUDE.md line 42 -->
  3. act on it themselves through the system, logged as "lead on behalf of the assignee".
<!-- CLAUDE.md line 43 -->
  A reassignment needs a short reason and is audited. It keeps all entered data, documents and comments. **It does not reset or pause anything:** the SLA keeps its original start date and its SLA version, and stage progress is unchanged. If the lead takes over L1 and also holds L2, the self-approval rule (B5) applies.
<!-- CLAUDE.md line 44 -->
  Absence records are optional and informational: an employee can record annual leave in advance, and the lead or an admin records sick or emergency leave. An absent person's tasks show an "absent" badge, and the lead is alerted. Separately, a task idle for N working days (default 2, a setting) alerts the lead even when no absence was recorded.
<!-- CLAUDE.md line 45 -->
- **Deactivated or deleted users (decision B14, 2026-10-26).** Deactivating or soft-deleting an account (reason and step-up MFA required; no hard delete of the row, amended 2026-11-12: a System Admin may permanently delete an already soft-deleted user with reason, step-up and typed confirmation; the account leaves lists and cannot sign in, its email, employee ID and phone are released for a new account, and the users row stays as a tombstone so past entries, audit rows and task history remain attributed; the last-admin guard applies) ends its sessions but moves nothing: its open tasks stay on the person with a "deactivated" badge, the Team Lead is alerted at once and uses the B12b choices (keep, reassign, act on behalf), and a level left with no eligible active holder goes to the System Admins' inbox as "no holder" (B10). The SLA never pauses or resets. A deleted account can be restored with its previous assignments, unless its employee ID or email now belongs to another account. The last-admin guard applies.
<!-- CLAUDE.md line 46 -->
- **Invite a new user by email (owner decision 2026-11-12, decision 5, migration 0091).** A System Admin, or a delegate holding `users.create` for all regions, invites a person by email and chooses at that moment what the account will hold: role assignments (permission level, team, regions, modules, profiles, end date), department, direct manager, groups and whether two-factor is enforced. The person opens the mailed one-time link (valid 72 hours by default, setting `invitations.expiry_hours`), chooses a password that follows the policy, and the account is created in one step; nothing exists before. Nobody invites with wider rights than their own: the ceilings of assigning apply, checked at the invitation and at every resend (admin level, privileged roles and groups need a System Admin and a fresh step-up). The database keeps only the SHA-256 of the token; every bad link answers the same 404, and the public routes are rate limited like sign-in. An invitation never carries a two-factor enrolment code: an admin issues it afterwards. Resend (new link, old one dies) and revoke are audited.
<!-- CLAUDE.md line 48 -->
- Data entry works three ways: manual entry, upload of the Master as an approved template, or upload of other approved templates. Every upload goes through batch → L2.
<!-- CLAUDE.md line 56 -->
  - The Sites module was named **Site Master**; since the owner request of 2026-11-22 the menu has no Site Master heading: its main entry is **Site Master** (all sites).
<!-- CLAUDE.md line 57 -->
  - It has a **stream filter** and one **sub-section per stream**. A sub-section shows and works on the sites' status in that stream only: its tasks, current step, late items and milestone.
<!-- CLAUDE.md line 58 -->
  - **Navigation (owner decision 2026-11-15, F15; replaces the 2026-11-05 navigation).** **Site Master** (owner request 2026-11-22, replaces the Site Master heading) is a main entry showing all sites with its own columns (Master, all 187 columns), with six sub-menus: Design & Acquisition (A:V), SOW (X:AF), CW (W and AG:BY), TE (BZ:EM), HOTO (EN:EZ) and O&M (FA:FM). Dismantle (FN:FW) is no longer a Site Master menu: it sits only under Registers & Logs. Each menu shows its columns in the normal list style; the Excel-like grid has no button (reachable only by `?layout=grid`, and `?view=grid` on a register). The defaults are these ranges; each Master column carries a set of menus (column metadata `site_master_sections`, migration 0101), so a column may appear in several menus (for example HOTO and O&M). An admin changes the set of a column with a reason, a step-up and an audit row (`PATCH /site360/columns/{ord}/sections`). The STATUS columns (FX:GE) appear in every menu and cannot be changed, and Site ID and Site Name (# to Site Name) are frozen in every menu. Every register (Dismantle, Procurement, GECOL Power, HLC, Permits & HSE, Warehouse, Quality Control, Issue Log, Risk Register, Change Control Log, Readiness & Handover, As-Built, Meetings, RF & Design, Acquisition, Contractors, Car Dispatcher, Financial Advances) sits under the main menu **Registers & Logs** (السجلات والقيود).
<!-- CLAUDE.md line 59 -->
  - **Navigation after the UI cleanup (plan `docs/plans/2026-11-23-next-ui-cleanup.md`, W1 to W8, 2026-11-24).** The main menu order is Work, Site Master, Registers & Logs, Data entry, **Library / المكتبة** (W5: **Forms / النماذج** generates a pre-filled form of a site, the signed scan goes back into the task's document slot and L2 approves it with the task; **Archive / الأرشيف** has one card per document type with approved, waiting review and missing counts, and a full list per type), then Administration. **Daily Plan** (W7) is its own entry in the Work group, right after My Work (`/my-work/daily-plan`). The site page has one row of stage tabs (W1). Every site-data list (Site Master and its menus, the site task table, every register, Approvals, My Work, the Archive) uses one table standard (W8): row numbers, counts from the server, search by a pasted list of Site IDs, the Display menu; every register also offers the Site Master layouts (W2: list, wide table, board, and the map where the register is site-scoped). Settings tabs, in order: Calendar, Workflow (the Master columns moved here from the removed Site360 tab, W3), SLA, Weights, Registers, Dropdown lists, Documents (sections Document types, Form templates, Archive, Mail; W5), Data, Alerts, Security, Dashboard, Display (the defaults of the Display menu, W8), Identity, My Work (Daily Plan settings, W7).
<!-- CLAUDE.md line 60 -->
  - Default streams are seed data, admin-configurable and versioned with the workflow:
<!-- CLAUDE.md line 61 -->
    - Design & Acquisition: stage 1;
<!-- CLAUDE.md line 62 -->
    - Civil Works: stages 2–4;
<!-- CLAUDE.md line 63 -->
    - Installation (TE): stages 5–8;
<!-- CLAUDE.md line 64 -->
    - Handover & Closure: stages 9–10.
<!-- CLAUDE.md line 65 -->
  - Spec: `docs/spec/registers-and-streams.md`.
<!-- CLAUDE.md line 74 -->
- The UI is in English by default, with Arabic (RTL) available as an instant switch. It has light and dark themes and uses the Cairo font, with ERPNext (frappe-ui) colors.
<!-- CLAUDE.md line 86 -->
- **Role assignment is many-to-many and works in both directions.** By role: pick a role (main or sub-role), then multi-select any number of registered employees by name (searchable list of everyone who signed in with M365), for example 12 Site Engineers in one action. By person: one employee can hold several main roles and several sub-roles at once. Each assignment row carries its own permission level, regions, modules and validity dates, so the same person can be an approver in one role and a data-entry user in another. Bulk actions include assign, remove, copy the assignments of one person to another, and an import from an approved Excel template. Every change is audited. **Overlaps (owner answer Q18, 2026-11-04):** two rows of the same person and role may not overlap in dates while sharing a region and a module; rows for other regions or modules are independent, and a bulk action skips the overlapping ones and shows the conflicts. The database refuses an overlapping row too (deferred check, 409 `already_assigned`; technical decision Q300, migration 0066).
<!-- CLAUDE.md line 88 -->
- System Admin is a group (one or more people) with full control. An admin can delegate full or partial rights, either time-bound or until revoked. A delegate cannot re-delegate or remove an admin, and at least one active admin must always exist. Every action by a delegate is logged as "X on behalf of System Admin".
<!-- CLAUDE.md line 90 -->
- **Direct admin edit (decision 2026-11-12 (2), migration 0088).** A System Admin (never a delegate) edits any site field at once (names, coordinates, region, cluster, scenario, scope flags, custom fields; the Site ID is immutable) and any task date (`POST /sites/{id}/admin-edits`, `POST /tasks/{id}/overrides` kind `edit_date`), with a reason and step-up, one audit row with before and after, the "Admin override" badge, and `POST /overrides/{id}/revert` while the field still holds what the override set. Non-admins keep the Change Control proposal path.
<!-- CLAUDE.md line 91 -->
- The seeded roles are plain roles (no parent role, owner decision 2026-10-29), editable in the UI.
<!-- CLAUDE.md line 96 -->
- **Dropdown lists (F17, 2026-11-15).** A list has a value type (text, number, date, person, site, vendor; checked on creation, locked once it has values), may be multi-select, and may depend on a parent list (each value names an active parent value; cycles refused). One active default per list. A value used by a dependent value or as the default cannot be deactivated. A hard delete is allowed only for an unused value; otherwise deactivate with a reason (migration 0102, contract 0.15.23).
<!-- CLAUDE.md line 100 -->
  - **Warehouse items:** added, renamed, edited and deactivated in the Warehouse register by the System Admin or a delegate. This covers name EN/AR, code, unit, category, serial tracking and need rules. Items are never deleted while used.
<!-- CLAUDE.md line 101 -->
  - **As-Built items:** the CW quantities and the TE configuration items are an editable item list, not fixed columns. They are added, renamed and deactivated in the As-Built register, with the same rights as above. Each As-Built item can be linked to a Warehouse item code (Q74).
<!-- CLAUDE.md line 102 -->
  - **CW and TE work fields:** the work entry fields of the CW and TE stages, in tasks and in their registers, can be added, renamed and edited through the custom-fields rules below.
<!-- CLAUDE.md line 103 -->
  - Every change is audited and versioned. Templates regenerate with a new version, and the Master-format export keeps each item's Master column when it has one.
<!-- CLAUDE.md line 105 -->
- **The workflow is edited in the system (owner decision 4, 2026-11-12, migration 0090, Settings > Workflow > Editor).** Task definitions (add, rename EN/AR, reorder, deactivate, counts toward the milestone, predecessors), the light data of milestones and gates, drafts and publishing all happen in the UI, through the `admin_wf_*` doors: System Admin or an all-regions delegate of `task_definitions` / `workflow_versions`, a reason, a step-up, an `If-Match` ETag, an audit row with before and after, and for publishing the typed confirmation `v<version>` and the structural freeze (B9). Cycles in predecessors are refused. The editor is three columns (owner request 2026-11-14, migration 0096, contract 0.15.16): milestones (add, rename EN/AR, drag to reorder, deactivate, delete), the tasks of the selected milestone (drag to reorder or onto another milestone, add between two tasks, rename, duplicate, deactivate, delete; parallel tasks have a side bracket), the gate after it (conditions of kind task, milestone, permit, `date_field` with a working-day offset of -365..365, SLA), and a detail panel (predecessors from any milestone, runs in parallel with, the task that closes the milestone via `PUT .../tasks/{code}/closing`, counts toward the milestone, SLA read-only with a link to Settings > SLA, documents). The top bar has the lock panel (one shared component with Settings > Rules), a shortcut to the site sequencing locks, a table view for bulk edits, and impact preview before publishing; on a phone the columns are steps with a back button. Open: SLA of a task is edited in Settings > SLA, not in the editor.
<!-- CLAUDE.md line 110 -->
    - the gate conditions (which tasks, permits or dates a gate waits for)
<!-- CLAUDE.md line 111 -->
    - the gate SLA
<!-- CLAUDE.md line 112 -->
    - whether a milestone counts in Project Status
<!-- CLAUDE.md line 113 -->
  - **Structural changes** (add, remove or reorder a milestone or gate, or move tasks between stages) are published as a new version of the workflow definition, with a reason and step-up MFA.
<!-- CLAUDE.md line 114 -->
    - New sites use the new version. For open sites the admin chooses, per site or in bulk, whether to migrate them; the migration preview shows which tasks move and which dates change.
<!-- CLAUDE.md line 115 -->
    - **Delete rule (owner 2026-11-13, flexibility with data safety):** `POST /workflow/versions/{v}/remove` hard deletes a task, milestone or gate in a draft only when no site data refers to it (site tasks, matrix cells, SLA rules, document types, baselines, gate history, the same code in another version); otherwise it deactivates it and answers `why` (the UI says why). A published version is never deleted from. `POST .../discard` drops a draft no site uses.
<!-- CLAUDE.md line 116 -->
    - Sites never silently change version. **Maximum flexibility (owner decision 2026-11-13):** from Settings the admin can add, edit, reorder and deactivate (never hard delete) any task, milestone and gate, move tasks between milestones, and edit every dependency link and gate condition; the structure of a draft is replaced with `PUT /workflow/versions/{version}`, and open sites are migrated (preview with a hash, then migrate) and can be reverted while nothing was approved on them since (migration 0094).
<!-- CLAUDE.md line 117 -->
  - Every milestone and gate keeps a stable internal code, so renames never break history, KPIs or reports. Each one also carries its Master export column.
<!-- CLAUDE.md line 118 -->
  - The screen warns when a change affects the Master-format export or the parallel-run comparison. During the parallel-run month the warning requires an explicit confirmation.
<!-- CLAUDE.md line 119 -->
  - Project Status and the dashboard read the active workflow version per site.
<!-- CLAUDE.md line 120 -->
  - **Freeze during pilot and parallel run (decision B9):** structural changes are blocked from the pilot start to the end of the parallel-run month. Only a System Admin can lift the freeze, with a written reason and step-up MFA, and the lift is audited. Light changes, and new tasks inside an existing stage (B8), stay allowed. **Owner decision 2026-11-13: the pilot is complete and the freeze is lifted.** The setting `workflow.structural_freeze` stays `null` (no window), so nothing is frozen by default; the admin may set a window again later (`PUT /settings/structural-freeze`: administer right on all regions, reason, step-up, `If-Match`; also after a lift, which locks again). While a freeze is active the doors for replacing the structure, removing a milestone or gate, moving a task to another milestone, choosing the closing task and publishing answer 409 `freeze_active`; the editor shows a banner and disables those actions with the reason. Lifting is `POST /settings/structural-freeze/lift` (System Admin, typed confirmation `structural-freeze`).
<!-- CLAUDE.md line 128 -->
- **Custom fields (like adding a column to the Master).** The admin can add fields to any register (Procurement PR/PO/WO, GECOL power, HLC fiber, RF survey and design, Acquisition, Permits, Warehouse, Quality, Issue, Risk, Change Control, Readiness & Handover, As-Built, Meetings), to sites and to tasks. Each field has: label EN/AR, type (short or long text, number, currency, percentage, date, date and time, yes/no, list, multi-list, user, multi-user, site, external party, warehouse item, email or phone, link, document with an automatic Document Library slot, read-only computed), required as a flag (never a block), validation (min/max, pattern), list values (themselves editable), default, order and section, which roles can see and which can edit it, whether it appears in templates, exports and the Master-format export (with its column), and whether it is shown in lists and filters. A field that no record ever held a value for is deleted for good; otherwise it is deactivated with a reason and can be reactivated, so history is kept (migration 0095, contract 0.15.15). Changing the type shows a conversion preview and needs step-up; columns the system depends on (natural keys, derived and workflow-linked) are protected: only rename, order, section and show or hide. The admin also manages sections and register names from Settings > Registers > Columns and from the grid header menu (hide and personal order are per user; add, delete and global order are admin-only). Templates regenerate with a new version when fields change; an older register template is accepted on upload with a summary (removed, added, renamed columns) before confirm, and rejected only when a column's type changed.
<!-- CLAUDE.md line 139 -->
- **SLA is fully editable by the admin, without code.** Each task has an SLA rule with a minimum and a maximum in working days (min = target/green, max = limit; above max = late), the start event it is measured from, and the calendar (weekend days and the holidays table). Optional overrides by delivery scenario or region are allowed. Rules are versioned with an effective date, a reason, and the person who changed them, and every change is audited. A task keeps the SLA version that was in force when it opened, so changing an SLA never rewrites past KPIs. When publishing a change, the admin can choose to apply it to tasks that are open now.
<!-- CLAUDE.md line 145 -->
- An acceptance cannot be approved while a snag of its own stream is open on the site (owner decision 2026-10-29): open CW snags block CW PAC and CW FAC, open TE snags block TE PAC and TE FAC. Its lock reason shows the count. A FAC cannot be generated before its DLP ends.
<!-- CLAUDE.md line 148 -->
- Seed content of the library: Stage 1 has A1 SAR (each candidate), A2 TSSR, A3 owner contract (or contract with the tower owner for an existing third-party tower) plus a civil aviation permit when near an airport, and A4 LLD. Stage 2 has B1 PR email (outsourced only), B2 PO/WO email or internal work order, B3 CW access permission, B4 STA/ST report (when tower analysis is required; it sits on task B5), B6 layout, and B7 approval email and CW DN. Stage 3 has B9 MOS proof; B11 has no document, and defects become QC snags. Document codes are document codes: each document sits on its real task code (owner answer Q129). Stages 4 to 10 are seeded from blueprint v1.0 and the Master, then reviewed by the product owner in the library screen. The default for every document is PDF or image, 20 MB, multiple files allowed.
<!-- CLAUDE.md line 155 -->
  - a form template the admin can edit. The owner's approved CW forms are HTML (`design/forms/source/`), so templates are HTML with placeholders and repeating blocks, rendered to PDF by headless Chromium on the internal server. The admin can upload a new template version; each generated PDF records the template version it used;
<!-- CLAUDE.md line 156 -->
  - data bindings (site, contractor, dates, signatories from the matrix, warehouse lines with quantities and serials, snag list);
<!-- CLAUDE.md line 157 -->
  - a numbering sequence (for example `DN-CW-TR-2026-0001`, configurable);
<!-- CLAUDE.md line 158 -->
  - a QR code that links back to the record.
<!-- CLAUDE.md line 172 -->
- **TE forms are deferred.** Each TE document will be classified in the Document Library as one of: issued by Company (generated by the system), issued by the vendor (uploaded only, with its metadata fields), or jointly signed (generated by the system, signed by both parties). The classification is agreed with the owner later and needs no code change.
<!-- CLAUDE.md line 185 -->
- **Notification policy** in Settings: on/off, timezone (the business time zone, `calc.timezone`), daily digest hour, thresholds with allowed ranges (approval reminder and escalation, SLA warning, rate cap per hour, retention), and a matrix of notification type × role/group with channels (in-app, email). Some types are mandatory and cannot be turned off (audit integrity failure, retention reduced). Security and system types go to System Admins only. Versioned and audited like other settings.
<!-- CLAUDE.md line 187 -->
- **Sign-in and security log**, separate from the Audit Log and the System/Error Log, readable by System Admins or the `view_security_log` grant; every read is audited. An identifier typed in the sign-in box that matches nobody is never stored as typed (it may be a password): only a masked keyed hash is kept, so repeated attempts can still be grouped.
<!-- CLAUDE.md line 189 -->
- **Online now**: admins see active sessions (status, last activity, current screen) and can end a user's sessions with a reason and step-up MFA. Background polling never extends the idle timeout.
<!-- CLAUDE.md line 191 -->
- **Typed confirmation** (type the target's code or name) is required, in addition to step-up MFA, for lifting the structural freeze, publishing a workflow version and dismantle.
<!-- CLAUDE.md line 193 -->
Non-functional requirements
<!-- CLAUDE.md line 194 -->
| Item | Value |
<!-- CLAUDE.md line 195 -->
|---|---|
<!-- CLAUDE.md line 196 -->
| Max data loss (RPO) | 15 minutes (WAL archiving every 15 min plus a nightly full backup) |
<!-- CLAUDE.md line 197 -->
| Max downtime (RTO) | 4 hours in working hours, with a standby server and a restore drill every quarter |
<!-- CLAUDE.md line 198 -->
| Backup retention | 14 daily, 8 weekly, 12 monthly, with one copy in another building |
<!-- CLAUDE.md line 199 -->
| Project data and documents | Life of the project plus 10 years, read-only archive after closure (ASSUMPTION: confirm against the contract and Company security policy) |
<!-- CLAUDE.md line 206 -->
- Colour tokens follow ERPNext (layout no longer does, see the next rule). Tokens are taken from the official frappe-ui design tokens (`frappe-ui/tailwind/tokens`, MIT, version 1.0.2), never from memory. We take the tokens and layout patterns, not the Vue components, the ERPNext logo or the ERPNext name. The font is Cairo. All tokens live in one file so a later Company brand changes nothing in the screens.
<!-- CLAUDE.md line 207 -->
- **Visual direction (owner decision 2026-11-01).** A calm layout with tabbed, chip-based navigation and interaction (collapsible sidebar, favourites, saved views, filters, column control, drawers, Board/Calendar). ERPNext/frappe-ui supplies the colour tokens and form conventions only, not the overall layout. The accent is the existing petrol `--accent`; green `--done` is reserved for "completed". Cairo and Lucide stay. No visual change may alter permissions, the approval path, SLA, gates, the source of truth, templates or the Master export.
<!-- CLAUDE.md line 208 -->
- The pipeline component reuses the style and motion of the dashboard pipeline in `docs/reference/legacy-dashboard/GSDN_Dashboard.html` (CSS "pipeline (signature)" and `function pipeline`): progress rings on nodes, a gradient fill track, and hover lift. It replaces the earlier site-page pipeline concept. Its presentation may be refined per the UI/UX plan §2.8 (variants A/B, owner picks); stage order, gates and calculations never change.
<!-- CLAUDE.md line 209 -->

<!-- CLAUDE.md line 210 -->
Rollout
<!-- CLAUDE.md line 211 -->
- A pilot on one region runs for 2 weeks. Then the system and the Master run in parallel for 1 month: Workspace exports a Master-format file and it is compared automatically with the live Master. The Master is retired after one month without material differences.
<!-- CLAUDE.md line 212 -->
- Training is per role: short Arabic videos, an in-app guide on first use, one live session per role group, and a Project Support champion.
<!-- CLAUDE.md line 213 -->
- Acceptance criteria: critical-path E2E tests pass, the real Master import matches 100% of milestone dates, no open critical bugs, and the performance targets are met.
<!-- CLAUDE.md line 214 -->
- Real data is uploaded through the system after it is complete.
<!-- CLAUDE.md line 218 -->
  - Partial exports keep the Master sheet and column layout for the chosen parts, so they can be compared with or pasted into the Master.
<!-- CLAUDE.md line 219 -->

<!-- CLAUDE.md line 220 -->
## Still open
<!-- CLAUDE.md line 221 -->
- The documents for stages 4 to 10: seeded, to be reviewed in the Document Library.
<!-- CLAUDE.md line 222 -->
- Real names per role: entered after go-live.
<!-- CLAUDE.md line 227 -->
- API: NestJS (TypeScript) with a PostgreSQL 16 database through Prisma. Background jobs run on BullMQ with Redis. Files go to S3-compatible storage (MinIO on-prem).
<!-- CLAUDE.md line 228 -->
- Auth: MSAL / Entra ID OIDC. Server-side RBAC plus a row-level region filter.
<!-- CLAUDE.md line 234 -->
- **Own your folders.** Each agent writes only inside its own folders. Changes needed elsewhere go as a request to tech-lead.
<!-- CLAUDE.md line 236 -->
- **Every piece of work ends in a pull request with comments (owner instruction 2026-10-28).** Never leave pushed work without a PR: open one (or update the open PR of the branch) with a description in the sections what changed / security / how it was tested / open, and post a comment that points the reviewer to the parts that need a careful human review (permissions, passwords, grants, migrations). After each later push to the same branch, add a short PR comment saying what the push changed. Follow the PR afterwards: fix CI failures and answer review comments.
<!-- CLAUDE.md line 237 -->
- Never invent business rules. If the spec is silent, add the question to `docs/spec/open-questions.md` and use a configurable default.
<!-- CLAUDE.md line 238 -->
- Use only synthetic data (fictional names) until the product owner releases real data. Never commit secrets.
<!-- CLAUDE.md line 239 -->
- **Keep `CHANGELOG.md` current through one collection PR.** A feature PR does not edit `CHANGELOG.md`. It carries its dated Arabic entry (heading: قرارات, إضافة, تعديل, أمان or مفتوح), the contract version and the migration number in its PR body; the collection PR is built last from the merged PR bodies in merge order.
<!-- CLAUDE.md line 240 -->
- **No PR is complete without its docs.** A change that adds or alters a feature updates, in the same PR or in a docs PR before the batch closes: the README feature list, HANDOVER, the plan or spec under `docs/`, `docs/reference/relations-map.md` when links change, SECURITY.md when security changes, the in-app guide, and the OpenAPI contract. The product name in text is "Telecom Site Delivery Workspace".
