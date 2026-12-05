# Decisions preserved from the removed `pmis/CLAUDE.md`

Status: preserved text, nothing changed. `pmis/CLAUDE.md` was removed from main in #2885 (history: `git show 70b9fe049^:pmis/CLAUDE.md`). Every line of that file is either quoted below, word for word, or mapped to an exact file and line on main that states the same decision (`docs/spec/claude-md-line-map.csv`, a match needs 60% of the sentence's word groups on one line). Three lines the owner cancelled are left out on his instruction.

Items: 195 lines.

---

<!-- CLAUDE.md line 1 -->
# Project rules for every agent
<!-- CLAUDE.md line 3 -->
This is a project management information system for telecom site delivery
(telecom sites across several regions). It replaces the Excel Site Master
as the system of record, with a two-level approval workflow on every task: L1 Data Entry and L2 Data Reviewer & Approver (recorded decision 2026-11-01).

<!-- CLAUDE.md line 5 -->
as the system of record, with a two-level approval workflow on every task: L1 Data Entry and L2 Data Reviewer & Approver (owner decision 2026-11-01).
<!-- CLAUDE.md line 7 -->
All paths below are relative to `pmis/` unless marked as repository root. The previous standalone dashboard is kept read-only in `docs/reference/legacy-dashboard/` as the reference for dashboard KPIs (P3) and the pipeline style: do not modify it.
<!-- CLAUDE.md line 9 -->
Read before any work:
<!-- CLAUDE.md line 10 -->
1. `docs/reference/GSDN_Workspace_Blueprint_v1.1.html`: the functional blueprint (sections 03, 06, 14, 17, 21).
<!-- CLAUDE.md line 11 -->
2. `docs/reference/GSDN_Rebuild_Decisions.md`: decisions D1–D88 that define the Master logic.
<!-- CLAUDE.md line 12 -->
3. The system itself is the reference for the Master structure (23 sheets, 187 columns): field names and calculations live in the database (`master_columns`, applied by the migrations), and a Master workbook in the legacy layout is generated on demand by the Master export (`POST /exports/master`). The `GSDN_Site_Master.xlsx` snapshot at the repository root is retired: it is no longer updated and nothing reads it.
<!-- CLAUDE.md line 13 -->
4. `docs/spec/` (written by domain-analyst) and `contracts/openapi.yaml` (owned by tech-lead).
<!-- CLAUDE.md line 15 -->
## Domain facts (do not change without an ADR)
<!-- CLAUDE.md line 16 -->
- Default workflow (seed version 1; milestones and gates are admin-configurable, see Configuration): 10 milestones in this order: Site Release, PRE-CW Completion, CW Completion, Site RFI, TE Completion, On-Air, TE PAC, KPI Acceptance, HOTO, Final Closure.
<!-- CLAUDE.md line 18 -->
- SLA counts working days. The weekend is Friday and Saturday (NETWORKDAYS.INTL code 7). Holidays come from a table.
<!-- CLAUDE.md line 19 -->
- **Holidays are managed in Settings → Calendar (decision B12).** The System Admin, or a delegate, can add, edit, delete and import holidays (date, name EN/AR, kind national/religious, "tentative" flag) and the weekend days, without code. Seed: `db/seed/holidays-2026-2027.csv`; religious dates are tentative until the admin confirms them on the official announcement, and the screen reminds the admin of tentative dates 14 days ahead. Every change is audited with before/after values and a reason. A change recalculates SLA due dates of open tasks; closed tasks keep their computed values. A banner shows while the table for the coming year is empty.
<!-- CLAUDE.md line 21 -->
- Regions: configured as master data (seeded by the database seed, editable in Settings). Documents do not list their names or count.
- Roles (recorded decision 2026-10-29): roles are flat, with no main/sub-role split. Seed: Project Manager, RF & Design / Acquisition Team Lead, CW Team Lead, TE Team Lead, Inventory Supervisor, Project Support, RF Engineer, MW Engineer, Acquisition Team, Power Engineer, GECOL Power Team, HLC Fiber Team, Site Engineers (CW), Site Engineers (TE), HOTO Engineer, Project Procurement Team and Management. Names and properties are editable in Roles & Responsibilities.
- Company supervising engineers (AAT SE) only supervise. TE installation steps through On-Air are the TE vendor's (A&T Global) responsibility.

<!-- CLAUDE.md line 22 -->
- Roles (owner decision 2026-10-29): roles are flat, with no main/sub-role split. Seed: Project Manager, RF & Design / Acquisition Team Lead, CW Team Lead, TE Team Lead, Inventory Supervisor, Project Support, RF Engineer, MW Engineer, Acquisition Team, Power Engineer, GECOL Power Team, HLC Fiber Team, Site Engineers (CW), Site Engineers (TE), HOTO Engineer, Project Procurement Team and Management. Names and properties are editable in Roles & Responsibilities.
<!-- CLAUDE.md line 25 -->
## Workflow rules (agreed with the product owner)
<!-- CLAUDE.md line 26 -->
- Login uses a local Workspace account now (ADR 0012) and the company Microsoft 365 account (Entra ID SSO) once IT registers the app. Each user is linked to a 4-digit employee ID.
- **One sign-in box, M365 does the sign-in (recorded decision 2026-10-25).** The login screen has one field: the employee types their email, employee ID or registered phone. Workspace looks it up in the staff registry, keeps the match server-side, and sends the browser to Microsoft 365; Microsoft performs the actual sign-in (password, MFA, Conditional Access). For privacy, the registry email is never put in the redirect: Microsoft pre-fills the account only when the employee typed their email; with an ID or phone they pick or type their account on the Microsoft page, and Workspace checks on return that it is the same person. On this M365 path Workspace never sees the password (local accounts are below). To avoid revealing who is registered, the screen behaves the same whether or not a match is found (no match = Microsoft sign-in without a hint). After the callback, the token's account must match the registry row that was looked up; otherwise the normal first-sign-in link rules apply.
- **Local sign-in is built now; M365 comes later beside it (recorded decision 2026-10-28, ADR 0012, replaces "deferred").** A System Admin (or a delegate) creates the account in Users & Roles with a temporary password, returned once; the user must change it at the first sign-in. The one sign-in box takes the employee ID, email or phone, plus the password. Every failure gives the same message; 5 failures lock the account for 15 minutes. **Two-factor (TOTP) for local accounts (recorded decision 2026-11-02):** a code from an authenticator app (RFC 6238, 6 digits) after the password, and again at step-up. A System Admin (or a delegate granted it) turns 2FA on or off for a user, with a reason and their own step-up, never for their own account. **Self-service (recorded decision 2026-11-02, ADR 0014 amendment 2):** any local user may turn 2FA on themselves from "My profile" (a full signed-in session plus a fresh password step-up; no admin enrolment code), and may turn it off with their password plus a TOTP or recovery code, **unless an admin enforced it**: turning 2FA on as an admin marks it "enforced by admin", and the admin can also mark or unmark it (reason, step-up, audited); while enforced, self-disable is refused (403 `two_factor_enforced`). A user whose 2FA is on but not yet set up must enrol (QR code) at the next sign-in before doing anything else, and gets one-time recovery codes. **A password alone can never enrol a phone (recorded decision 2026-11-02):** turning 2FA on or resetting it gives the admin a one-time enrolment code (8 characters, XXXX-XXXX, shown once, valid 72 hours by default, setting `two_factor.enrol_code_hours`) that the admin hands to the user in person or by phone; the user enters it before the QR code is shown, a wrong code counts toward the same 15-minute lock as a wrong TOTP code, it works once, and the admin can issue a new one (reason and step-up, audited). The admin can reset a user's 2FA (lost phone), which forces a new enrolment with a new code. The secret is encrypted at rest; every change is audited and shown as a badge on Users & Roles. When M365 is added both methods stay: M365 is the main one, and the admin can turn local sign-in off per user or for everyone. The first System Admin is created by the installer on the server.
- **My profile (recorded decision 2026-11-02, migration 0044; recorded decisions 2026-11-04, migration 0058).** Each user edits their own display name, language and theme (audited with before/after); employee ID, email, status, roles, team, regions, department and manager stay admin-owned. **Changing the email is a request**: the user submits the new email with their password, it waits as pending, and a System Admin or a delegate holding `users.edit` for all regions approves or rejects it with a reason (never their own); only an approval changes the login email, uniqueness is checked, admins and the user are told in the inbox, and the user may cancel while pending. **The new address is verified first (Q158):** a one-time code is mailed to it and the user enters it in the profile; without it the admin may approve only after recording the documented identity check. The old and the new address are told by mail, without sensitive data. **Changing the phone is also a request (D156), because the phone is a sign-in identifier:** the same rules as the email (password, one pending request per user, uniqueness checked, decided by a System Admin or an all-regions `users.edit` delegate, never their own, audited, the user is told, cancel while pending); the phone is no longer self-edited. The password change from the profile needs the current password, follows the same policy and lock as sign-in, ends the other sessions and is for local accounts only (an M365 user sees a note). **An approved email change ends all of the user's sessions** (the email is a sign-in identifier; a phone change keeps them; technical decision Q303, migration 0066). **Turning two-factor off (Q161)**, by the user or by an admin, ends the user's other sessions (all of them for an admin "off"), deletes the recovery codes and sends a security notice.
- **Two approval levels, fixed rule (recorded decision 2026-11-01).** Every task, register record and Dismantle part has exactly two levels: **L1 = Data Entry** (enters the data and submits) and **L2 = Data Reviewer & Approver** (reviews and approves; the decision is final; a rejection returns to L1 with a mandatory note). There are no other levels and the number of levels is not configurable. Who holds L1 and L2 is chosen in Roles & Responsibilities and the Responsibility Matrix. **A person (or role or group) can be granted L1 only, L2 only, or both L1 and L2 together** — an explicit option in Roles & Responsibilities; when the same person holds both, their submission is the final approval under the self-approval rule (B5: step-up, flagged in KPIs and the audit log, shown in advance on the matrix screen). **Exception (recorded decision D230b, 2026-11-04): QC snags have no self-approval** — whoever raised, found or fixed a snag can never approve its closure or decide its evidence (403 `self_approval_forbidden`, migration 0056).
<!-- CLAUDE.md line 27 -->
- **One sign-in box, M365 does the sign-in (owner decision 2026-10-25).** The login screen has one field: the employee types their email, employee ID or registered phone. Workspace looks it up in the staff registry, keeps the match server-side, and sends the browser to Microsoft 365; Microsoft performs the actual sign-in (password, MFA, Conditional Access). For privacy, the registry email is never put in the redirect: Microsoft pre-fills the account only when the employee typed their email; with an ID or phone they pick or type their account on the Microsoft page, and Workspace checks on return that it is the same person. On this M365 path Workspace never sees the password (local accounts are below). To avoid revealing who is registered, the screen behaves the same whether or not a match is found (no match = Microsoft sign-in without a hint). After the callback, the token's account must match the registry row that was looked up; otherwise the normal first-sign-in link rules apply.
<!-- CLAUDE.md line 28 -->
- **Local sign-in is built now; M365 comes later beside it (owner decision 2026-10-28, ADR 0012, replaces "deferred").** A System Admin (or a delegate) creates the account in Users & Roles with a temporary password, returned once; the user must change it at the first sign-in. The one sign-in box takes the employee ID, email or phone, plus the password. Every failure gives the same message; 5 failures lock the account for 15 minutes. **Two-factor (TOTP) for local accounts (owner decision 2026-11-02):** a code from an authenticator app (RFC 6238, 6 digits) after the password, and again at step-up. A System Admin (or a delegate granted it) turns 2FA on or off for a user, with a reason and their own step-up, never for their own account. **Self-service (owner decision 2026-11-02, ADR 0014 amendment 2):** any local user may turn 2FA on themselves from "My profile" (a full signed-in session plus a fresh password step-up; no admin enrolment code), and may turn it off with their password plus a TOTP or recovery code, **unless an admin enforced it**: turning 2FA on as an admin marks it "enforced by admin", and the admin can also mark or unmark it (reason, step-up, audited); while enforced, self-disable is refused (403 `two_factor_enforced`). A user whose 2FA is on but not yet set up must enrol (QR code) at the next sign-in before doing anything else, and gets one-time recovery codes. **A password alone can never enrol a phone (owner decision 2026-11-02):** turning 2FA on or resetting it gives the admin a one-time enrolment code (8 characters, XXXX-XXXX, shown once, valid 72 hours by default, setting `two_factor.enrol_code_hours`) that the admin hands to the user in person or by phone; the user enters it before the QR code is shown, a wrong code counts toward the same 15-minute lock as a wrong TOTP code, it works once, and the admin can issue a new one (reason and step-up, audited). The admin can reset a user's 2FA (lost phone), which forces a new enrolment with a new code. The secret is encrypted at rest; every change is audited and shown as a badge on Users & Roles. When M365 is added both methods stay: M365 is the main one, and the admin can turn local sign-in off per user or for everyone. The first System Admin is created by the installer on the server.
<!-- CLAUDE.md line 29 -->
- **My profile (owner decision 2026-11-02, migration 0044; owner decisions 2026-11-04, migration 0058).** Each user edits their own display name, language and theme (audited with before/after); employee ID, email, status, roles, team, regions, department and manager stay admin-owned. **Changing the email is a request**: the user submits the new email with their password, it waits as pending, and a System Admin or a delegate holding `users.edit` for all regions approves or rejects it with a reason (never their own); only an approval changes the login email, uniqueness is checked, admins and the user are told in the inbox, and the user may cancel while pending. **The new address is verified first (Q158):** a one-time code is mailed to it and the user enters it in the profile; without it the admin may approve only after recording the documented identity check. The old and the new address are told by mail, without sensitive data. **Changing the phone is also a request (D156), because the phone is a sign-in identifier:** the same rules as the email (password, one pending request per user, uniqueness checked, decided by a System Admin or an all-regions `users.edit` delegate, never their own, audited, the user is told, cancel while pending); the phone is no longer self-edited. The password change from the profile needs the current password, follows the same policy and lock as sign-in, ends the other sessions and is for local accounts only (an M365 user sees a note). **An approved email change ends all of the user's sessions** (the email is a sign-in identifier; a phone change keeps them; technical decision Q303, migration 0066). **Turning two-factor off (Q161)**, by the user or by an admin, ends the user's other sessions (all of them for an admin "off"), deletes the recovery codes and sends a security notice.
<!-- CLAUDE.md line 30 -->
- **Two approval levels, fixed rule (owner decision 2026-11-01).** Every task, register record and Dismantle part has exactly two levels: **L1 = Data Entry** (enters the data and submits) and **L2 = Data Reviewer & Approver** (reviews and approves; the decision is final; a rejection returns to L1 with a mandatory note). There are no other levels and the number of levels is not configurable. Who holds L1 and L2 is chosen in Roles & Responsibilities and the Responsibility Matrix. **A person (or role or group) can be granted L1 only, L2 only, or both L1 and L2 together** — an explicit option in Roles & Responsibilities; when the same person holds both, their submission is the final approval under the self-approval rule (B5: step-up, flagged in KPIs and the audit log, shown in advance on the matrix screen). **Exception (owner decision D230b, 2026-11-04): QC snags have no self-approval** — whoever raised, found or fixed a snag can never approve its closure or decide its evidence (403 `self_approval_forbidden`, migration 0056).
<!-- CLAUDE.md line 31 -->
- **The model is two levels, as built.** Older notes, the first Blueprint and some code comments mention "Entry, Review, Approve" or three levels; they are superseded (CHANGELOG 79; migrations 0032, 0035, 0050, 0054; contract 0.6.1 fixes `approval_levels` at 2). Do not add a third level.
<!-- CLAUDE.md line 32 -->
- Changing who holds a level applies to new tasks and to open tasks not yet submitted. A task snapshots its holders at first submission and finishes on them, including after a rejection sends it back to L1 (decision B7, adapted).
<!-- CLAUDE.md line 33 -->
- The Responsibility Matrix (editable in the UI) decides who holds L1 and L2, per stage. If one person holds both levels, the self-approval rule (B5) applies and is logged.
<!-- CLAUDE.md line 34 -->
- Matrix rows for registers and Dismantle (decision B11): besides the stage rows, the matrix has one row per register (Procurement PR/PO/WO, GECOL, HLC, Permits & HSE, Warehouse, Quality, Issue, Risk, Change Control, Readiness & Handover, As-Built, Meetings, Contractors, Car Dispatcher, Financial Advances) and one row for Dismantle. Each row has its own L1 and L2 holders, set by the admin.
<!-- CLAUDE.md line 35 -->
- The unit of approval is the whole task: dates plus documents.
<!-- CLAUDE.md line 36 -->
- A rejection goes back from L2 to L1 and must carry a note. Every task has a comment thread.
<!-- CLAUDE.md line 37 -->
- Rejection of a self-approval (decision B6, adapted): when one person holds L1 and L2, a later reopening or rejection by an admin returns the task to that person at L1 with the note; resubmission is again a self-approval and is logged again.
- Batch uploads can be approved row by row or all at once. **System Admin "approve all as is" (recorded decision 2026-11-12, migration 0087):** a System Admin can approve every open row of a task-stream upload batch in one call, whoever holds L2 (reason and step-up, audited per row). Rows that lack an actual date, a document or another required value are approved with what they have and flagged "incomplete" and "admin override" (excluded or flagged in KPIs like other overrides); the gaps stay visible through `site_data_gaps`. Uploaders keep the normal path.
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
- **Invite a new user by email (recorded decision 2026-11-12, decision 5, migration 0091).** A System Admin, or a delegate holding `users.create` for all regions, invites a person by email and chooses at that moment what the account will hold: role assignments (permission level, team, regions, modules, profiles, end date), department, direct manager, groups and whether two-factor is enforced. The person opens the mailed one-time link (valid 72 hours by default, setting `invitations.expiry_hours`), chooses a password that follows the policy, and the account is created in one step; nothing exists before. Nobody invites with wider rights than their own: the ceilings of assigning apply, checked at the invitation and at every resend (admin level, privileged roles and groups need a System Admin and a fresh step-up). The database keeps only the SHA-256 of the token; every bad link answers the same 404, and the public routes are rate limited like sign-in. An invitation never carries a two-factor enrolment code: an admin issues it afterwards. Resend (new link, old one dies) and revoke are audited.
- Visibility defaults to everything. It can be limited per user to one or more regions and to selected modules.
<!-- CLAUDE.md line 46 -->
- **Invite a new user by email (owner decision 2026-11-12, decision 5, migration 0091).** A System Admin, or a delegate holding `users.create` for all regions, invites a person by email and chooses at that moment what the account will hold: role assignments (permission level, team, regions, modules, profiles, end date), department, direct manager, groups and whether two-factor is enforced. The person opens the mailed one-time link (valid 72 hours by default, setting `invitations.expiry_hours`), chooses a password that follows the policy, and the account is created in one step; nothing exists before. Nobody invites with wider rights than their own: the ceilings of assigning apply, checked at the invitation and at every resend (admin level, privileged roles and groups need a System Admin and a fresh step-up). The database keeps only the SHA-256 of the token; every bad link answers the same 404, and the public routes are rate limited like sign-in. An invitation never carries a two-factor enrolment code: an admin issues it afterwards. Resend (new link, old one dies) and revoke are audited.
<!-- CLAUDE.md line 48 -->
- Data entry works three ways: manual entry, upload of the Master as an approved template, or upload of other approved templates. Every upload goes through batch → L2.
<!-- CLAUDE.md line 49 -->
- **Approved templates only.** The system issues each template with an ID and version embedded in the file (hidden sheet `_tpl` containing `template_id` and `version`). A user downloads the template from beside the task or from the Templates page, fills it, and uploads that same template. Uploads without a valid embedded ID and version are rejected. Each rejection is written to the System Log.
- Registers are separate modules, each with its own menu: Procurement (PR/PO/WO), Contractors, GECOL power, HLC fiber, Permits & HSE, Warehouse, Quality, Issue Log (several issues per site), Risk Register, Change Control, Readiness & Handover, As-Built, and Meetings. RF & Design and Acquisition, which are sheets in the Master, are registers too.
- **Field assignments, Car Dispatcher and Financial Advances (recorded decisions 2026-11-07, Q495–Q512, plan `docs/plans/2026-11-07-assignments-fleet-advances.md`).**
<!-- CLAUDE.md line 51 -->
- **Field assignments, Car Dispatcher and Financial Advances (owner decisions 2026-11-07, Q495–Q512, plan `docs/plans/2026-11-07-assignments-fleet-advances.md`).**
<!-- CLAUDE.md line 52 -->
  - There is **no separate assignments register**: the Procurement record is the assignment, for companies (PO/WO, Outsourced or TE Vendor) and for internal teams (internal work order, In-House). Field work without a PO/WO (Survey, Acquisition Visit, Inspection, Maintenance, Emergency) is a Procurement record with one of these scopes, In-House, no PR. Its "Assignment" section adds the Company engineers (each supervisor or executor), the field-work dates, "vehicle required" and "advance required" (a "not required" answer needs a reason), and a derived **Ready to mobilize** (approved, vehicle reserved or not required, advance actually disbursed or not required). These fields have no Master column; the PR-PO export is unchanged.
<!-- CLAUDE.md line 53 -->
  - Two new registers, each with its own matrix row: **Car Dispatcher** (vehicles and bookings; a vehicle can never be reserved twice for overlapping dates; one booking opens per approved assignment, more can be added; extension or new request) and **Financial Advances** (individual by default, group with one named custodian; requested, approved and disbursed amounts, expenses with receipts approved by the Finance L2 and never by the custodian, settlement with a derived balance; top-up or extension linked to the original; may stay open after the work closes; LYD only; amounts visible only to Finance, the Project Manager, the custodian and the custodian's Team Lead). The Car Dispatcher has nothing to do with the Warehouse DN/RN dispatch. Advances are field custody only, not project accounting. Neither register is part of the Master-format export.
<!-- CLAUDE.md line 54 -->
  - Approving an assignment at L2 opens the booking and the advance requests together. Workflow tasks MOB-1 (stage 1), MOB-2 (stage 2, after B2) and MOB-5 (stage 5) follow "Ready to mobilize"; they count toward no milestone and sit in no gate condition, so milestones, gates, weights and existing SLA are unchanged.
- **Site Master and streams (recorded decision 2026-10-29).**
  - The Sites module was named **Site Master**; since the owner request of 2026-11-22 the menu has no Site Master heading: its main entry is **Site Master** (all sites).
  - It has a **stream filter** and one **sub-section per stream**. A sub-section shows and works on the sites' status in that stream only: its tasks, current step, late items and milestone.
  - **Navigation (recorded decision 2026-11-15, F15; replaces the 2026-11-05 navigation).** **Site Master** (owner request 2026-11-22, replaces the Site Master heading) is a main entry showing all sites with its own columns (Master, all 187 columns), with six sub-menus: Design & Acquisition (A:V), SOW (X:AF), CW (W and AG:BY), TE (BZ:EM), HOTO (EN:EZ) and O&M (FA:FM). Dismantle (FN:FW) is no longer a Site Master menu: it sits only under Registers & Logs. Each menu shows its columns in the normal list style; the Excel-like grid has no button (reachable only by `?layout=grid`, and `?view=grid` on a register). The defaults are these ranges; each Master column carries a set of menus (column metadata `site_master_sections`, migration 0101), so a column may appear in several menus (for example HOTO and O&M). An admin changes the set of a column with a reason, a step-up and an audit row (`PATCH /site360/columns/{ord}/sections`). The STATUS columns (FX:GE) appear in every menu and cannot be changed, and Site ID and Site Name (# to Site Name) are frozen in every menu. Every register (Dismantle, Procurement, GECOL Power, HLC, Permits & HSE, Warehouse, Quality Control, Issue Log, Risk Register, Change Control Log, Readiness & Handover, As-Built, Meetings, RF & Design, Acquisition, Contractors, Car Dispatcher, Financial Advances) sits under the main menu **Registers & Logs** (السجلات والقيود).
<!-- CLAUDE.md line 55 -->
- **Site Master and streams (owner decision 2026-10-29).**
<!-- CLAUDE.md line 56 -->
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
<!-- CLAUDE.md line 66 -->
- **Two entry ways everywhere (owner confirmation 2026-10-29).** The Site Master and every other register accept either manual entry or an approved template (download, fill, upload the same template). Both go through L1 → L2.
<!-- CLAUDE.md line 68 -->
- Audit Log readers (decision B4): System Admins and the Project Manager see all of it. Each Team Lead sees the entries for their own modules and regions only. Anyone else gets it only through the `view_audit` grant in the permission grid, scoped like any other grant (B3). Every read of the Audit Log is itself audited.
- **Messages and announcements (recorded decision 2026-10-28, ADR 0013).**
<!-- CLAUDE.md line 69 -->
- **Messages and announcements (owner decision 2026-10-28, ADR 0013).**
<!-- CLAUDE.md line 70 -->
  - Each user may have a **direct manager** and a **department** (an admin-managed list), set by the System Admin or a delegate on the Users & Roles screen.
<!-- CLAUDE.md line 71 -->
  - **Messages:** a thread between an employee and their direct manager (either side may start it); a System Admin may write to anyone. Only the two participants can read it. The original message shows first, then the replies newest first. Messages are never edited or deleted.
<!-- CLAUDE.md line 72 -->
  - **Announcements:** sent by a System Admin or a delegate (`announcements.create`) to everyone, or to chosen users, groups, roles and departments. The recipients are fixed when it is sent. Each recipient must answer in a **blocking pop-up**: agree, or disagree with a mandatory note. Answers are final.
<!-- CLAUDE.md line 73 -->
  - The sender and the System Admins see the results (counts, answers, notes, who has not answered) and can export them.
<!-- CLAUDE.md line 74 -->
- The UI is in English by default, with Arabic (RTL) available as an instant switch. It has light and dark themes and uses the Cairo font, with ERPNext (frappe-ui) colors.
<!-- CLAUDE.md line 76 -->
## Decisions agreed with the product owner (2026-10-24)
<!-- CLAUDE.md line 77 -->
Stack and platform
<!-- CLAUDE.md line 78 -->
- NestJS with PostgreSQL. Hosting is on an internal server, never cloud.
<!-- CLAUDE.md line 79 -->
- Login is Microsoft 365 (Entra ID) for Company employees only. Vendors, contractors, GECOL, HLC and suppliers never log in. Staff enter their data and upload their documents for them, and every task still shows the external party responsible for it (for example A&T Global) so delays are attributed correctly.
<!-- CLAUDE.md line 80 -->
- Two-factor authentication: enforced through Entra Conditional Access. The API checks the token's `amr` claim for `mfa` behind an admin toggle (off until IT enables MFA). Step-up re-authentication is required for final approval, role/matrix/group changes, delegation, deletes and admin overrides. One break-glass local admin account exists, with TOTP, usable from the internal network only, and every use is logged and emailed. **Per-user MFA exemption (owner request 2026-10-25):** a System Admin (or a delegate granted it) can remove Workspace MFA requirement for any registered user, until revoked or until an end date. The exempted user then signs in and passes step-up without `amr = mfa`. It needs a reason and the acting admin's own step-up MFA, nobody can exempt themselves, it is audited with before/after values, the user is emailed, and the Users & Roles screen shows an "MFA exempt" badge. It removes only Workspace check; MFA enforced by Entra Conditional Access is changed by IT in Entra, not in Workspace.
<!-- CLAUDE.md line 81 -->
- Notifications go in-app and by email.
<!-- CLAUDE.md line 83 -->
Roles, groups and administration
<!-- CLAUDE.md line 84 -->
- **Staff registry (owner request 2026-10-25, settles B13).** A registry of Company staff holds employee ID (4 digits), name EN/AR, phone, email, position, team and region. It is the list checked at first sign-in: the entered employee ID must exist in the registry and not already be linked to another account. A draft with synthetic rows is seeded and replaced with real data later. Wherever a person is shown as holding a task (task grid, drawer, Approvals, My Work, matrix), their employee ID is shown beside the name; hovering or focusing it opens a small card with the registry data. Phone and email in the card follow visibility settings kept in the registry screen: by default every signed-in Company employee sees them; the admin (or a delegate) can choose which roles, groups or persons see or do not see each field, and can hide a field for a single employee. Maintained by the System Admin or a delegate, imported from an approved template, audited, never hard-deleted. Owned by the `people-registry` agent.
<!-- CLAUDE.md line 85 -->
- Users & Roles screen. A user signs in with M365 the first time and enters a 4-digit employee ID. The account stays "Pending assignment" and sees nothing until an admin assigns its main role, sub-roles, team (CW/TE/both), permission level (view / L1 / L2 / admin), regions, visible modules and status.
<!-- CLAUDE.md line 86 -->
- **Role assignment is many-to-many and works in both directions.** By role: pick a role (main or sub-role), then multi-select any number of registered employees by name (searchable list of everyone who signed in with M365), for example 12 Site Engineers in one action. By person: one employee can hold several main roles and several sub-roles at once. Each assignment row carries its own permission level, regions, modules and validity dates, so the same person can be an approver in one role and a data-entry user in another. Bulk actions include assign, remove, copy the assignments of one person to another, and an import from an approved Excel template. Every change is audited. **Overlaps (owner answer Q18, 2026-11-04):** two rows of the same person and role may not overlap in dates while sharing a region and a module; rows for other regions or modules are independent, and a bulk action skips the overlapping ones and shows the conflicts. The database refuses an overlapping row too (deferred check, 409 `already_assigned`; technical decision Q300, migration 0066).
<!-- CLAUDE.md line 87 -->
- Groups: named sets of users (for example "System Admins", "CW Approvers Region A"). A matrix cell (L1 or L2) accepts users, roles, groups or a mix. A task assigned to a group shows in every member's inbox; the first member to act claims it. Default rule is any one member; it can be set per cell to "all members must approve". (Decision B10) Under "all members must approve", one member's rejection rejects the task and sends it back with that note. A task whose level has no eligible holder (for example an expired assignment with no replacement) goes to the System Admins' inbox with an immediate alert and shows on the dashboard as "no holder"; it is never skipped automatically.
<!-- CLAUDE.md line 88 -->
- System Admin is a group (one or more people) with full control. An admin can delegate full or partial rights, either time-bound or until revoked. A delegate cannot re-delegate or remove an admin, and at least one active admin must always exist. Every action by a delegate is logged as "X on behalf of System Admin".
<!-- CLAUDE.md line 89 -->
- Admin overrides are all allowed: unlock a stage or task, skip or mark N/A, accept without document or workflow, reopen an approved task, edit any date, and change the rules (documents, SLA, templates, gates, L1/L2 holders, QC photo rules) from settings screens without code. Each override requires a reason and step-up MFA, is written to the audit log with before/after values, shows an "Admin override" badge, is reversible, and is excluded from or flagged in KPIs.
<!-- CLAUDE.md line 90 -->
- **Direct admin edit (decision 2026-11-12 (2), migration 0088).** A System Admin (never a delegate) edits any site field at once (names, coordinates, region, cluster, scenario, scope flags, custom fields; the Site ID is immutable) and any task date (`POST /sites/{id}/admin-edits`, `POST /tasks/{id}/overrides` kind `edit_date`), with a reason and step-up, one audit row with before and after, the "Admin override" badge, and `POST /overrides/{id}/revert` while the field still holds what the override set. Non-admins keep the Change Control proposal path.
- The seeded roles are plain roles (no parent role, recorded decision 2026-10-29), editable in the UI.
- Approval always has two levels: L1, then L2, for every stage, register and Dismantle (recorded decision 2026-11-01). The admin chooses the holders, not the number of levels.

<!-- CLAUDE.md line 91 -->
- The seeded roles are plain roles (no parent role, owner decision 2026-10-29), editable in the UI.
<!-- CLAUDE.md line 92 -->
- Approval always has two levels: L1, then L2, for every stage, register and Dismantle (owner decision 2026-11-01). The admin chooses the holders, not the number of levels.
<!-- CLAUDE.md line 94 -->
Configuration owned by the System Admin (or a delegate)
<!-- CLAUDE.md line 95 -->
- **Every create, rename, edit, deactivate or delete of configuration is a System Admin action**, or that of a person the admin delegated it to. Examples are task definitions, fields, lists, documents, templates, SLA, weights, warehouse items and roles. The Roles & Responsibilities settings decide who may do what. Each change is audited with before/after values, needs a reason, and is versioned. Nothing referenced by data is hard-deleted; it is deactivated.
<!-- CLAUDE.md line 96 -->
- **Dropdown lists (F17, 2026-11-15).** A list has a value type (text, number, date, person, site, vendor; checked on creation, locked once it has values), may be multi-select, and may depend on a parent list (each value names an active parent value; cycles refused). One active default per list. A value used by a dependent value or as the default cannot be deactivated. A hard delete is allowed only for an unused value; otherwise deactivate with a reason (migration 0102, contract 0.15.23).
<!-- CLAUDE.md line 97 -->
- **Delegation covers anything, to anyone.** The System Admin can delegate any action in the permission grid (including configuration: warehouse items, task definitions, custom fields, lists, documents, templates, SLA, weights, workflow versions, roles and permission profiles) to any person, any role or any group, for all regions or selected ones, time-bound or until revoked. Delegation is configured in the Roles & Responsibilities settings and is simply a permission grant. The database checks every configuration write against the actor's effective permission (`app_has_permission`), not against a fixed admin flag, so a delegated person can do exactly what was delegated and nothing more. Safeguards stay: nobody can grant rights to themselves, a delegate cannot re-delegate unless the admin explicitly allows it for that delegation, a delegate cannot remove an admin, there is always at least one active admin, and every delegated action is logged as "X on behalf of System Admin".
<!-- CLAUDE.md line 98 -->
- **Warehouse item master data** (item names, units, categories, design-based need rules) is edited by the System Admin, and by the Inventory Supervisor only through delegation from the admin.
- **Items and work fields are data, never fixed columns (recorded decision 2026-10-29).**
<!-- CLAUDE.md line 99 -->
- **Items and work fields are data, never fixed columns (owner decision 2026-10-29).**
<!-- CLAUDE.md line 100 -->
  - **Warehouse items:** added, renamed, edited and deactivated in the Warehouse register by the System Admin or a delegate. This covers name EN/AR, code, unit, category, serial tracking and need rules. Items are never deleted while used.
<!-- CLAUDE.md line 101 -->
  - **As-Built items:** the CW quantities and the TE configuration items are an editable item list, not fixed columns. They are added, renamed and deactivated in the As-Built register, with the same rights as above. Each As-Built item can be linked to a Warehouse item code (Q74).
<!-- CLAUDE.md line 102 -->
  - **CW and TE work fields:** the work entry fields of the CW and TE stages, in tasks and in their registers, can be added, renamed and edited through the custom-fields rules below.
<!-- CLAUDE.md line 103 -->
  - Every change is audited and versioned. Templates regenerate with a new version, and the Master-format export keeps each item's Master column when it has one.
- **Task definitions are editable.** The admin can add new tasks or sub-steps inside any existing stage (for example a new step in PRE-CW or CW, or in TE), and can rename, reorder, change predecessors, or deactivate tasks. A new task gets its SLA rule, Document Library slots, template and matrix cells like any other task. Milestones and phase gates are also configurable (see the next rule). Each task has a flag "counts toward the stage milestone" (default yes), so the admin decides whether a new task blocks the milestone. (Decision B8) When a new counting task is added, the screen warns that the milestone date may move later than the Master; during the parallel-run month the admin must confirm explicitly, and the comparison report tags the resulting date difference "caused by an added task" so it is not counted as an import error. Changes apply to new site tasks. For open sites the admin chooses whether to add the new task to them. **Insert between (owner request 2026-11-13, migration 0094):** the new task may be placed among existing tasks with predecessors and successors; the chosen successors get it as a predecessor and, if the admin asks, lose the old direct link (cascade rewiring), a preview of the affected chain is shown before saving, and a cycle is refused. Predecessors and successors of any task are editable within the same version.
- **The workflow is edited in the system (recorded decision 4, 2026-11-12, migration 0090, Settings > Workflow > Editor).** Task definitions (add, rename EN/AR, reorder, deactivate, counts toward the milestone, predecessors), the light data of milestones and gates, drafts and publishing all happen in the UI, through the `admin_wf_*` doors: System Admin or an all-regions delegate of `task_definitions` / `workflow_versions`, a reason, a step-up, an `If-Match` ETag, an audit row with before and after, and for publishing the typed confirmation `v<version>` and the structural freeze (B9). Cycles in predecessors are refused. The editor is three columns (owner request 2026-11-14, migration 0096, contract 0.15.16): milestones (add, rename EN/AR, drag to reorder, deactivate, delete), the tasks of the selected milestone (drag to reorder or onto another milestone, add between two tasks, rename, duplicate, deactivate, delete; parallel tasks have a side bracket), the gate after it (conditions of kind task, milestone, permit, `date_field` with a working-day offset of -365..365, SLA), and a detail panel (predecessors from any milestone, runs in parallel with, the task that closes the milestone via `PUT .../tasks/{code}/closing`, counts toward the milestone, SLA read-only with a link to Settings > SLA, documents). The top bar has the lock panel (one shared component with Settings > Rules), a shortcut to the site sequencing locks, a table view for bulk edits, and impact preview before publishing; on a phone the columns are steps with a back button. Open: SLA of a task is edited in Settings > SLA, not in the editor.
<!-- CLAUDE.md line 104 -->
- **Task definitions are editable.** The admin can add new tasks or sub-steps inside any existing stage (for example a new step in PRE-CW or CW, or in TE), and can rename, reorder, change predecessors, or deactivate tasks. A new task gets its SLA rule, Document Library slots, template and matrix cells like any other task. Milestones and phase gates are also configurable (see the next rule). Each task has a flag "counts toward the stage milestone" (default yes), so the admin decides whether a new task blocks the milestone. (Decision B8) When a new counting task is added, the screen warns that the milestone date may move later than the Master; the admin must confirm explicitly, and the comparison report tags the resulting date difference "caused by an added task" so it is not counted as an import error. Changes apply to new site tasks. For open sites the admin chooses whether to add the new task to them. **Insert between (owner request 2026-11-13, migration 0094):** the new task may be placed among existing tasks with predecessors and successors; the chosen successors get it as a predecessor and, if the admin asks, lose the old direct link (cascade rewiring), a preview of the affected chain is shown before saving, and a cycle is refused. Predecessors and successors of any task are editable within the same version.
<!-- CLAUDE.md line 105 -->
- **The workflow is edited in the system (owner decision 4, 2026-11-12, migration 0090, Settings > Workflow > Editor).** Task definitions (add, rename EN/AR, reorder, deactivate, counts toward the milestone, predecessors), the light data of milestones and gates, drafts and publishing all happen in the UI, through the `admin_wf_*` doors: System Admin or an all-regions delegate of `task_definitions` / `workflow_versions`, a reason, a step-up, an `If-Match` ETag, an audit row with before and after, and for publishing the typed confirmation `v<version>` and the structural freeze (B9). Cycles in predecessors are refused. The editor is three columns (owner request 2026-11-14, migration 0096, contract 0.15.16): milestones (add, rename EN/AR, drag to reorder, deactivate, delete), the tasks of the selected milestone (drag to reorder or onto another milestone, add between two tasks, rename, duplicate, deactivate, delete; parallel tasks have a side bracket), the gate after it (conditions of kind task, milestone, permit, `date_field` with a working-day offset of -365..365, SLA), and a detail panel (predecessors from any milestone, runs in parallel with, the task that closes the milestone via `PUT .../tasks/{code}/closing`, counts toward the milestone, SLA read-only with a link to Settings > SLA, documents). The top bar has the lock panel (one shared component with Settings > Rules), a shortcut to the site sequencing locks, a table view for bulk edits, and impact preview before publishing; on a phone the columns are steps with a back button. Open: SLA of a task is edited in Settings > SLA, not in the editor.
<!-- CLAUDE.md line 106 -->
- **Milestones and phase gates are configurable by the admin (decision 2026-10-25, replaces "fixed").**
<!-- CLAUDE.md line 107 -->
  - **Light changes, applied immediately:**
<!-- CLAUDE.md line 108 -->
    - rename (EN/AR display names)
<!-- CLAUDE.md line 109 -->
    - custom fields on milestones and gates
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
    - Sites never silently change version. **Maximum flexibility (recorded decision 2026-11-13):** from Settings the admin can add, edit, reorder and deactivate (never hard delete) any task, milestone and gate, move tasks between milestones, and edit every dependency link and gate condition; the structure of a draft is replaced with `PUT /workflow/versions/{version}`, and open sites are migrated (preview with a hash, then migrate) and can be reverted while nothing was approved on them since (migration 0094).
<!-- CLAUDE.md line 116 -->
    - Sites never silently change version. **Maximum flexibility (owner decision 2026-11-13):** from Settings the admin can add, edit, reorder and deactivate (never hard delete) any task, milestone and gate, move tasks between milestones, and edit every dependency link and gate condition; the structure of a draft is replaced with `PUT /workflow/versions/{version}`, and open sites are migrated (preview with a hash, then migrate) and can be reverted while nothing was approved on them since (migration 0094).
<!-- CLAUDE.md line 117 -->
  - Every milestone and gate keeps a stable internal code, so renames never break history, KPIs or reports. Each one also carries its Master export column.
<!-- CLAUDE.md line 118 -->
  - The screen warns when a change affects the Master-format export. The warning requires an explicit confirmation.
<!-- CLAUDE.md line 119 -->
  - Project Status and the dashboard read the active workflow version per site.
<!-- CLAUDE.md line 120 -->
  - **Structural freeze (decision B9):** structural changes are blocked for the freeze window. Only a System Admin can lift the freeze, with a written reason and step-up MFA, and the lift is audited. Light changes, and new tasks inside an existing stage (B8), stay allowed. The setting `workflow.structural_freeze` stays `null` (no window), so nothing is frozen by default; the admin may set a window again later (`PUT /settings/structural-freeze`: administer right on all regions, reason, step-up, `If-Match`; also after a lift, which locks again). While a freeze is active the doors for replacing the structure, removing a milestone or gate, moving a task to another milestone, choosing the closing task and publishing answer 409 `freeze_active`; the editor shows a banner and disables those actions with the reason. Lifting is `POST /settings/structural-freeze/lift` (System Admin, typed confirmation `structural-freeze`).
<!-- CLAUDE.md line 121 -->
- **Roles are fully admin-defined.** The seeded roles are seed data only. The admin can create a new role with:
<!-- CLAUDE.md line 122 -->
  - a name (EN/AR) and a description of its duties
<!-- CLAUDE.md line 123 -->
  - a default permission profile
<!-- CLAUDE.md line 124 -->
  - default regions and modules
<!-- CLAUDE.md line 125 -->
  - whether it may hold matrix levels (L1 / L2)
<!-- CLAUDE.md line 127 -->
  Example: a **Management** role with "view the dashboard and progress reports", read-only on all modules and all regions, and no entry or approval. Roles can be renamed or deactivated (never deleted while assigned). Every change is audited.
<!-- CLAUDE.md line 128 -->
- **Custom fields (like adding a column to the Master).** The admin can add fields to any register (Procurement PR/PO/WO, GECOL power, HLC fiber, RF survey and design, Acquisition, Permits, Warehouse, Quality, Issue, Risk, Change Control, Readiness & Handover, As-Built, Meetings), to sites and to tasks. Each field has: label EN/AR, type (short or long text, number, currency, percentage, date, date and time, yes/no, list, multi-list, user, multi-user, site, external party, warehouse item, email or phone, link, document with an automatic Document Library slot, read-only computed), required as a flag (never a block), validation (min/max, pattern), list values (themselves editable), default, order and section, which roles can see and which can edit it, whether it appears in templates, exports and the Master-format export (with its column), and whether it is shown in lists and filters. A field that no record ever held a value for is deleted for good; otherwise it is deactivated with a reason and can be reactivated, so history is kept (migration 0095, contract 0.15.15). Changing the type shows a conversion preview and needs step-up; columns the system depends on (natural keys, derived and workflow-linked) are protected: only rename, order, section and show or hide. The admin also manages sections and register names from Settings > Registers > Columns and from the grid header menu (hide and personal order are per user; add, delete and global order are admin-only). Templates regenerate with a new version when fields change; an older register template is accepted on upload with a summary (removed, added, renamed columns) before confirm, and rejected only when a column's type changed.
<!-- CLAUDE.md line 130 -->
Permissions (part of Roles & Responsibilities settings)
<!-- CLAUDE.md line 131 -->
- Beyond the matrix (L1 / L2), each role or assignment has a **permission grid per module and screen**: view, create, edit, delete, approve, export, import, download documents, see the audit log, and administer. Optional **field-level** rules hide or make read-only specific fields, including custom fields. Navigation shows only what the person may use. Permission sets can be saved as named profiles and applied to many assignments. Effective permission (decision B3) = union of the person's active assignments, each assignment limited to its own regions and modules. Scopes never cross: a CW role in Region A plus an approver group in Region B shows CW in Region A and the review work in Region B, not CW in Region B. All of this is configured in the Roles & Responsibilities settings and audited.
<!-- CLAUDE.md line 133 -->
Business rules
<!-- CLAUDE.md line 134 -->
- SLA for D-1 (TE Access) is measured from TE Installation Readiness (the Site RFI date), not from Site Release.
<!-- CLAUDE.md line 136 -->
- Cluster: use the Master rule. Each site's optimization gate opens from its own TE PAC. KPI Acceptance is recorded once per cluster and applied to all its sites. The site page shows cluster progress ("6 of 9 sites at TE PAC") as information only.
<!-- CLAUDE.md line 137 -->
- Project Status stays as it is, ending at HOTO. Final Closure gets a separate KPI: sites closed, % closed, and pending CW FAC / TE FAC with their age.
<!-- CLAUDE.md line 139 -->
- **SLA is fully editable by the admin, without code.** Each task has an SLA rule with a minimum and a maximum in working days (min = target/green, max = limit; above max = late), the start event it is measured from, and the calendar (weekend days and the holidays table). Optional overrides by delivery scenario or region are allowed. Rules are versioned with an effective date, a reason, and the person who changed them, and every change is audited. A task keeps the SLA version that was in force when it opened, so changing an SLA never rewrites past KPIs. When publishing a change, the admin can choose to apply it to tasks that are open now.
<!-- CLAUDE.md line 140 -->
- **Project Status weights are editable by the admin, without code.** This covers the 8 activity weights (default 12/8/5/25/20/12/13/5), the weights of the 45 items within each activity, and each item's unit and measure. It also covers the other weighted formulas, the health index and delay attribution. The screen validates that weights sum to 100% at each level before publishing. Weight sets are versioned with an effective date, a reason and the person who changed them, and every change is audited. Current progress is recalculated with the active set. Saved weekly snapshots keep the values computed at the time, and a report can be re-run with an older weight set for comparison.
<!-- CLAUDE.md line 141 -->
- Workspace-only features: delay attribution and project health index are in version 1. HSE incidents and clock-in are deferred to the mobile app. Team capacity and certificates are dropped.
<!-- CLAUDE.md line 143 -->
Documents and QC
<!-- CLAUDE.md line 144 -->
- **Acceptance documents and QC photos are different things.** Acceptance documents (TE PAC, SSV, CW FAC, TE FAC, HOTO and so on) are the official forms, filled, signed, scanned and uploaded. They close their task through the approval workflow. QC photos are photos of a fixed defect. Wherever a QC check or snag exists, the site engineer uploads fresh photos of the fix, then the L2 approves, which closes that snag.
- An acceptance cannot be approved while a snag of its own stream is open on the site (recorded decision 2026-10-29): open CW snags block CW PAC and CW FAC, open TE snags block TE PAC and TE FAC. Its lock reason shows the count. A FAC cannot be generated before its DLP ends.
<!-- CLAUDE.md line 145 -->
- An acceptance cannot be approved while a snag of its own stream is open on the site (owner decision 2026-10-29): open CW snags block CW PAC and CW FAC, open TE snags block TE PAC and TE FAC. Its lock reason shows the count. A FAC cannot be generated before its DLP ends.
<!-- CLAUDE.md line 146 -->
- QC photo requirements are configured per snag type: minimum count, required shot types, formats (JPG/PNG/HEIC), and maximum size. Photos taken before the snag was raised are rejected using the EXIF date. A missing EXIF date is accepted with an "unknown capture date" flag for the L2.
<!-- CLAUDE.md line 147 -->
- **Document Library (admin).** Every document is defined in data, never in code: name EN/AR, kind (scanned document, photo, email, report, approved Excel template), placement (one or more tasks, QC, or a register), mandatory or conditional (with the rule), formats and size, minimum/maximum files, photo rules, expiry date, and an optional blank form to download. On publish, the admin chooses whether it applies to new tasks only or also to open tasks. Approved tasks never change. Documents are deactivated, never deleted, except a document type that never had a file or a blank form: a System Admin may delete it, with a reason, audited (migration 0097, `admin_delete_document_type`).
<!-- CLAUDE.md line 148 -->
- Seed content of the library: Stage 1 has A1 SAR (each candidate), A2 TSSR, A3 owner contract (or contract with the tower owner for an existing third-party tower) plus a civil aviation permit when near an airport, and A4 LLD. Stage 2 has B1 PR email (outsourced only), B2 PO/WO email or internal work order, B3 CW access permission, B4 STA/ST report (when tower analysis is required; it sits on task B5), B6 layout, and B7 approval email and CW DN. Stage 3 has B9 MOS proof; B11 has no document, and defects become QC snags. Document codes are document codes: each document sits on its real task code (owner answer Q129). Stages 4 to 10 are seeded from blueprint v1.0 and the Master, then reviewed by the product owner in the library screen. The default for every document is PDF or image, 20 MB, multiple files allowed.
<!-- CLAUDE.md line 149 -->
- Upload UI uses one named slot per required document, showing status (missing, uploaded, in review, approved, rejected with reason). Files can be dragged onto a slot, clicked, or taken with the phone camera. For a multi-file upload, the type is suggested from the file name and confirmed in a dropdown. Conditional slots appear only when they apply. "Submit for review" stays disabled until every mandatory slot is filled.
<!-- CLAUDE.md line 150 -->
- Download is available from the task, from the site Documents tab (filterable), and in bulk as a zip (per site, per stage, or per document type across sites). Superseded versions are kept and downloadable. Files are named automatically `SITE_TASK_DOC_APPROVEDDATE.ext`. Every download is written to the audit log.
<!-- CLAUDE.md line 152 -->
Generated documents (forms issued by the system)
<!-- CLAUDE.md line 153 -->
- **Default approver (decision B2):** the stage's main role approves (for example CW Team Lead for CW stages, TE Team Lead for TE stages), and the Project Manager approves Final Closure. This is seed data and is editable in Roles & Responsibilities.
<!-- CLAUDE.md line 154 -->
- **CW forms are issued by the system**: CW DN (material delivery to the contractor or site), CW RN (return note), CW PAC, CW FAC and the Snag list. Each is a Document Library entry of kind "generated form" with:
<!-- CLAUDE.md line 155 -->
  - a form template the admin can edit. The owner's approved CW forms are HTML (`design/forms/source/`), so templates are HTML with placeholders and repeating blocks, rendered to PDF by headless Chromium on the internal server. The admin can upload a new template version; each generated PDF records the template version it used;
<!-- CLAUDE.md line 156 -->
  - data bindings (site, contractor, dates, signatories from the matrix, warehouse lines with quantities and serials, snag list);
<!-- CLAUDE.md line 157 -->
  - a numbering sequence (for example `DN-CW-TR-2026-0001`, configurable);
<!-- CLAUDE.md line 158 -->
  - a QR code that links back to the record.
<!-- CLAUDE.md line 159 -->
- **Flow**:
<!-- CLAUDE.md line 160 -->
  1. The responsible person prepares the record. For DN/RN this is the warehouse movement lines; for PAC/FAC it is the site data and snags.
<!-- CLAUDE.md line 161 -->
  2. The system generates the numbered PDF.
<!-- CLAUDE.md line 162 -->
  3. The PDF is printed and signed on paper.
<!-- CLAUDE.md line 163 -->
  4. The signed scan is uploaded into the same slot.
<!-- CLAUDE.md line 164 -->
  5. The upload goes through the approval workflow.
- **Item tables come from the system, not from the form.** The DN and RN line tables are built from the warehouse movement lines (item master: description, UOM; quantities approved, dispatched or returned; serials when tracked). Only items with a quantity are printed, plus a configurable number of blank rows. The fixed 28-item lists in the source forms become seed data for the CW item master. The PAC "Accepted Item List (BoQ)" prints the CW As-Built quantities (recorded decision 2026-10-29), with a warning per item where the net DN minus RN differs. The PAC acceptance checklist is entered in Workspace and printed filled. The PAC snag list comes from the site's QC snags with their closure status. FAC references its PAC automatically.
<!-- CLAUDE.md line 165 -->
- **Item tables come from the system, not from the form.** The DN and RN line tables are built from the warehouse movement lines (item master: description, UOM; quantities approved, dispatched or returned; serials when tracked). Only items with a quantity are printed, plus a configurable number of blank rows. The fixed 28-item lists in the source forms become seed data for the CW item master. The PAC "Accepted Item List (BoQ)" prints the CW As-Built quantities (owner decision 2026-10-29), with a warning per item where the net DN minus RN differs. The PAC acceptance checklist is entered in Workspace and printed filled. The PAC snag list comes from the site's QC snags with their closure status. FAC references its PAC automatically.
<!-- CLAUDE.md line 166 -->
- **Pre-filled vs signed by hand.** The system fills every data field: ref no., dates, site, region (checked), contractor, PO/WO, warehouse, quantities, snags, and the names and positions of signatories from the Responsibility Matrix. Signatures and stamps stay blank for wet signature, and the signed scan is uploaded back into the same slot.
<!-- CLAUDE.md line 167 -->
- **Warehouse link**: an approved DN posts the stock issue to the site, and an approved RN posts the return. Until approval, the quantities show as "pending issue" or "pending return", and stock is reserved so it cannot be issued twice.
<!-- CLAUDE.md line 168 -->
- **Guards**:
<!-- CLAUDE.md line 169 -->
  - CW PAC cannot be generated while any CW snag on the site is open.
<!-- CLAUDE.md line 171 -->
  - Every generation, void and download is audited.
<!-- CLAUDE.md line 172 -->
- **TE forms are deferred.** Each TE document will be classified in the Document Library as one of: issued by Company (generated by the system), issued by the vendor (uploaded only, with its metadata fields), or jointly signed (generated by the system, signed by both parties). The classification is agreed with the owner later and needs no code change.
<!-- CLAUDE.md line 174 -->
Defects Liability Period (DLP)
<!-- CLAUDE.md line 175 -->
- Defaults: CW 3 months, TE 12 months, counted from the PAC date. Each is a System Admin setting (`dlp.months.cw`, `dlp.months.te`), versioned; a PAC keeps the value in force when it was issued.
<!-- CLAUDE.md line 177 -->
Self-approval (decision B5)
<!-- CLAUDE.md line 178 -->
- If one person holds both L1 and L2 of a task (granted together in Roles & Responsibilities), their submission becomes the final approval. It needs step-up MFA, is flagged "self-approval" in KPIs and the audit log, and the matrix screen shows the case in advance.
<!-- CLAUDE.md line 180 -->
Mobile app (later, design for it now)
<!-- CLAUDE.md line 181 -->
- A site engineer sees only the tasks assigned to them. The in-app camera stamps every photo, visibly and in metadata, with site ID, name, address, registered coordinates, device GPS, date/time, engineer, and task.
<!-- CLAUDE.md line 182 -->
- The geofence check flags a photo taken more than 300 m (configurable) from the site. Proof tasks (MOS, QC) accept the in-app camera only. Capture works offline and syncs later with the original timestamp.

Administration screens (recorded approval 2026-10-26, patterns taken from a reference system; our rules win where they differ)
<!-- CLAUDE.md line 184 -->
Administration screens (owner approval 2026-10-26, patterns taken from a reference system; our rules win where they differ)
<!-- CLAUDE.md line 185 -->
- **Notification policy** in Settings: on/off, timezone (the business time zone, `calc.timezone`), daily digest hour, thresholds with allowed ranges (approval reminder and escalation, SLA warning, rate cap per hour, retention), and a matrix of notification type × role/group with channels (in-app, email). Some types are mandatory and cannot be turned off (audit integrity failure, retention reduced). Security and system types go to System Admins only. Versioned and audited like other settings.
<!-- CLAUDE.md line 186 -->
- **Every settings save rejects unknown keys and returns field-level errors**, including rules across fields (for example, escalation must come after the reminder).
<!-- CLAUDE.md line 187 -->
- **Sign-in and security log**, separate from the Audit Log and the System/Error Log, readable by System Admins or the `view_security_log` grant; every read is audited. An identifier typed in the sign-in box that matches nobody is never stored as typed (it may be a password): only a masked keyed hash is kept, so repeated attempts can still be grouped.
<!-- CLAUDE.md line 188 -->
- **Log integrity check**: the Audit Log and the security log are append-only hash chains; an admin button verifies each chain and lists any break.
<!-- CLAUDE.md line 189 -->
- **Online now**: admins see active sessions (status, last activity, current screen) and can end a user's sessions with a reason and step-up MFA. Background polling never extends the idle timeout.
<!-- CLAUDE.md line 190 -->
- **Log retention**: System Log and security log retention are settings with a minimum (90 and 365 days); reducing one needs a reason and step-up and raises a mandatory alert. The Audit Log stays 10 years and is not settable.
<!-- CLAUDE.md line 191 -->
- **Typed confirmation** (type the target's code or name) is required, in addition to step-up MFA, for lifting the structural freeze, publishing a workflow version and dismantle.
<!-- CLAUDE.md line 193 -->
Non-functional requirements
<!-- CLAUDE.md line 194 -->
| Item | Value |
<!-- CLAUDE.md line 195 -->
|---|---|
<!-- CLAUDE.md line 201 -->
| System/error log | 12 months, then purged automatically |
<!-- CLAUDE.md line 203 -->
| Security | TLS on the internal network; encrypted backups |
<!-- CLAUDE.md line 205 -->
Brand and UI
<!-- CLAUDE.md line 206 -->
- Colour tokens follow ERPNext (layout no longer does, see the next rule). Tokens are taken from the official frappe-ui design tokens (`frappe-ui/tailwind/tokens`, MIT, version 1.0.2), never from memory. We take the tokens and layout patterns, not the Vue components, the ERPNext logo or the ERPNext name. The font is Cairo. All tokens live in one file so a later Company brand changes nothing in the screens.
- **Visual direction (recorded decision 2026-11-01).** A calm layout with tabbed, chip-based navigation and interaction (collapsible sidebar, favourites, saved views, filters, column control, drawers, Board/Calendar). ERPNext/frappe-ui supplies the colour tokens and form conventions only, not the overall layout. The accent is the existing petrol `--accent`; green `--done` is reserved for "completed". Cairo and Lucide stay. No visual change may alter permissions, the approval path, SLA, gates, the source of truth, templates or the Master export.
<!-- CLAUDE.md line 207 -->
- **Visual direction (owner decision 2026-11-01).** A calm layout with tabbed, chip-based navigation and interaction (collapsible sidebar, favourites, saved views, filters, column control, drawers, Board/Calendar). ERPNext/frappe-ui supplies the colour tokens and form conventions only, not the overall layout. The accent is the existing petrol `--accent`; green `--done` is reserved for "completed". Cairo and Lucide stay. No visual change may alter permissions, the approval path, SLA, gates, the source of truth, templates or the Master export.
<!-- CLAUDE.md line 208 -->
- The pipeline component reuses the style and motion of the dashboard pipeline in `docs/reference/legacy-dashboard/GSDN_Dashboard.html` (CSS "pipeline (signature)" and `function pipeline`): progress rings on nodes, a gradient fill track, and hover lift. It replaces the earlier site-page pipeline concept. Its presentation may be refined per the UI/UX plan §2.8 (variants A/B, owner picks); stage order, gates and calculations never change.
<!-- CLAUDE.md line 214 -->
- Real data is uploaded through the system after it is complete.
<!-- CLAUDE.md line 215 -->
- **Full project export to a Master file, on demand (owner request 2026-10-25).** Any user with the `export` grant can download, at any time, the whole project data as one Excel file in the exact Site Master layout (all sheets and the 187 columns, plus custom fields that carry a Master export column). It runs as a background job and the file is offered for download when ready. The content is limited to the caller's regions and modules (B3); a System Admin gets everything. Every export and download is audited.
<!-- CLAUDE.md line 216 -->
  - **Full or partial, chosen from a list (owner request 2026-10-25).** The export dialog offers "Whole project (full Master)" or a multi-select list of parts: each register (Procurement PR/PO/WO, GECOL, HLC, Permits & HSE, Warehouse, Quality, Issue, Risk, Change Control, Readiness & Handover, As-Built, Meetings, Contractors), Sites and milestones, tasks by stage, Project Status, Dismantle. The parts offered are only those the user may export.
<!-- CLAUDE.md line 217 -->
  - Every list screen (each register, Sites, tasks) also has an **Export** button that exports exactly the current view, with its filters and columns, through the same export service.
<!-- CLAUDE.md line 218 -->
  - Partial exports keep the Master sheet and column layout for the chosen parts, so they can be compared with or pasted into the Master.
<!-- CLAUDE.md line 220 -->
## Still open
<!-- CLAUDE.md line 221 -->
- The documents for stages 4 to 10: seeded, to be reviewed in the Document Library.
<!-- CLAUDE.md line 222 -->
- Real names per role: entered after go-live.
<!-- CLAUDE.md line 223 -->
- The final Company brand.
<!-- CLAUDE.md line 225 -->
## Default stack (change only through an ADR by tech-lead)
<!-- CLAUDE.md line 227 -->
- API: NestJS (TypeScript) with a PostgreSQL 16 database through Prisma. Background jobs run on BullMQ with Redis. Files go to S3-compatible storage (MinIO on-prem).
<!-- CLAUDE.md line 228 -->
- Auth: MSAL / Entra ID OIDC. Server-side RBAC plus a row-level region filter.
<!-- CLAUDE.md line 229 -->
- Tests: Vitest, Supertest, and Playwright.
<!-- CLAUDE.md line 230 -->
- Deployment: Docker Compose on the internal server.
<!-- CLAUDE.md line 232 -->
## Working agreement between agents
<!-- CLAUDE.md line 233 -->
- **Contract first.** No endpoint is built before it exists in `contracts/openapi.yaml`. The web app uses MSW mocks generated from the contract until the API is ready.
<!-- CLAUDE.md line 234 -->
- **Own your folders.** Each agent writes only inside its own folders. Changes needed elsewhere go as a request to tech-lead.
<!-- CLAUDE.md line 235 -->
- **Small PRs** to `develop`. Each PR includes tests and a short note covering what changed, how it was tested, and any open questions.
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
