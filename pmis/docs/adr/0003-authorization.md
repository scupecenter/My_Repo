# ADR 0003: Authorization: assignments, the permission grid, region RLS and DB defence in depth

- Status: Item 7 Accepted (the security review fix; database-engineer is implementing it). Item 6 is Accepted by tech-lead as the follow-up and is a request to database-engineer. Items 3 and 9 need confirmation from the product owner (gate report, questions B3 and B4).
- Related: owner-answers-2026-11-04.md "Role assignment is many-to-many", "Groups", "System Admin is a group", "Permissions"; stories AU-06, AU-10..AU-13, VI-01..VI-06, MX-02b; migrations 0003 (RLS, `pmis_migrator`, `admin_transfer_site_region`), 0004 (assignments), 0005 (`admin_repoint_sla`) and 0007 (permission grid, field rules, resolvers).

## Context
- Access comes from many-to-many assignment rows (`user_role_assignments` with `_regions`, `_modules` and `_profiles`). Each row has its own permission level, regions, modules, validity dates and **permission profiles**.
- A profile (`permission_profiles`) holds grid grants (`permission_grants`: module or `module.screen` × action). The actions are: view, create, edit, delete, approve, export, import, download_documents, view_audit and administer.
- Field-level rules (`field_permissions`) give field × (role or profile) → hidden / read / edit.
- Migration 0007 adds the resolvers `app_resolve_permissions(user)`, `app_has_permission(user, module, action)` and `app_resolve_field_access(user, field)`.
- Protection bypasses depend on the database role `pmis_migrator` (migrations and seed), never on a session setting. Region transfer and SLA re-point go only through the definer functions `admin_transfer_site_region` and `admin_repoint_sla`. A new task reaches open sites only through `admin_add_task_to_open_sites`.
- **The gap.** The API sets `app.region_ids` and `app.user_id` with `set_config`. These are plain session settings that any SQL running as `pmis_app` can also set. The admin definer functions accept any session whose `app.region_ids = '*'`. RLS therefore protects against API logic bugs, but not against SQL injection or a compromised app role.
- The identity tables (`users`, `user_role_assignments` and its children, `groups`, `group_members`, `delegations`) have no RLS and can be written directly by `pmis_app`.

## Decision
1. **Effective permission is a set of tuples.**
   - Each active assignment `a` grants grid(profiles of a) × modules(a) × regions(a).
   - The person's permission is the union of these sets, plus delegated rights (item 5).
   - This matches owner-answers-2026-11-04.md ("union … limited by their regions and modules") and VI-03b: Tripoli with all modules plus Benghazi with Warehouse only gives Quality = Tripoli and Warehouse = Tripoli and Benghazi.
   - It replaces the screens.md phrase "highest of the active rows". Nothing is compared across rows.
2. **Levels, profiles and field rules.**
   - The assignment's **permission level** (view < entry < review < approve < admin, each including the lower ones, Q18) decides **matrix eligibility** only (ADR 0004). A Review holder needs level ≥ review for the task's module and region.
   - The **grid** decides screen and action rights, through `app_has_permission`. An assignment with no profile grants no grid rights. Bulk assign therefore always carries at least one `profile_id`, defaulting to the seeded profile of the role (seed-plan 9a).
   - **Field rules** come from `app_resolve_field_access`, and the most permissive rule wins. With no rule, the entity permission decides. The API removes hidden fields from responses, exports and audit reads, and rejects writes to read-only fields with 403 `field_read_only`.
   - Navigation is built from `GET /me` (`effective.nav`).
   - **Roles are admin-defined** (owner-answers-2026-11-04.md, 2026-10-25). A role carries a name (EN/AR), duties, an optional parent role (which makes it a sub-role), a default profile, default regions and modules, and the flag `can_hold_matrix_levels`.
     - The defaults only pre-fill new assignments. Changing them later does not rewrite existing rows.
     - A role with `can_hold_matrix_levels = false` (for example Management: read-only, all modules, all regions) is never offered in a matrix cell. Holder resolution also ignores it, even if the level on its assignment is higher.
     - A role is deactivated, never deleted while assigned. Role writes go through the `idm_*` path (item 7).
   - "See the audit log" is the grant `view_audit`. It is seeded for System Admins and the Project Manager. This settles the LG-03 vs screens.md conflict as configuration.
3. **Regions per module.**
   - `app_resolve_permissions` limits modules per assignment, but regions are one union per user (`app_resolve_region_ids`). With one union, the VI-03b user would see Benghazi Quality rows.
   - Decision: the region set is resolved **per module**: `app_resolve_region_ids(user, module_key)` (request to database-engineer).
   - The API's per-transaction context uses the module of the endpoint. Cross-module lists (My Work, Approvals) use the union, and the API filters each row against the module of its task.
   - A site outside the set returns 404 (VI-02). An empty set fails closed.
4. **Writes** are checked against the tuple of the target (action, module, region). Workflow actions also need matrix eligibility (ADR 0004).
5. **System Admin and delegation.**
   - An admin is an `active` member of the group with `groups.is_system_admins`. The break-glass account has admin rights but never counts toward "at least one active admin".
   - A **full** delegation gives every admin right except: creating delegations, changing the membership of the System Admins group, and ending or demoting an admin. A **partial** delegation lists rights from the closed list `delegable_right` in the contract.
   - A delegate's actions are written with `on_behalf_of` = the delegating admin.
   - Migration 0007 §D says the definer functions only see a `*` session and that delegation is checked in the API. Item 7 moves this check into the database (`app_actor_is_admin(action)`).
6. **Closing the session-setting gap (the remaining limit of item 7): decided by tech-lead. IMPLEMENTED in migration 0069 (`db/sql/068_session_context.sql`), P1-DB-03, 2026-11-04.** The design below stands; the amendment that follows says how it was built.
   - **As built (migration 0069).**
     - **Key.** 32 random bytes. The API reads them from `PMIS_CONTEXT_KEY` (hex); the database keeps them in `pmis_context_keys`, owned by `pmis_definer`, with `pmis_app` and PUBLIC revoked and row security on without a policy. Several keys may exist: the API signs with one and every unexpired key verifies (rotation: `app_ctx_key_install(hex, retire_after)`, RUNBOOK section 9). The installer creates the key once, writes it to `pmis.env`, loads it into the table and keeps it on update.
     - **`app_begin(p_ctx jsonb, p_sig bytea)`** is the only door (EXECUTE for `pmis_app` only; SECURITY DEFINER, `search_path` without `pg_temp`, owner `pmis_definer`). `p_ctx` holds the fields `v, user_id, on_behalf, session_id, auth_method, mfa, stepup_until, via, request_id, ip, user_agent, device, job_name, issued_at`; any other field is refused. `p_sig` is HMAC-SHA256(key, `'begin|' || txid_current() || '|' ||` canonical text), where the canonical text is each field as `<byte length>:<value>` (a missing one as `-`) joined with `|`. The comparison is constant time (`ctx_eq` looks at every byte). A signature is valid only in the transaction it was made for.
     - **It refuses** a bad signature, an `issued_at` older than 30 s or more than 5 s in the future, an unknown, suspended, disabled or deleted user, and a delegation the user does not hold. `pending_assignment` users are accepted (they sign in today and see nothing: their region set is empty). A context with no user is a job with no person: no actor, no region.
     - **It derives, never trusts:** the region set (`'*'` for a System Admin, else `app_resolve_region_ids`, the union the API used), the admin status (`app_user_is_system_admin`), the delegation (`app_user_delegations`) and whether the step-up is still running (`stepup_until` against the database clock).
     - **Storage: option (b), a MAC over transaction-local settings, not the TEMP table.** The derived context is written to `app.ctx` and `app.ctx_mac` (`<key id>.<hex>`, the MAC being HMAC-SHA256(key, `'ctx|' || txid || '|' ||` the text of `app.ctx`)). The accessors recompute the MAC. `pmis_app` can read and overwrite both settings, but it cannot produce a MAC for a text it changed, and a MAC copied from another transaction does not verify in this one (cases CX-30 to CX-34). Why not the TEMP table: (1) it has to be created in every pooled connection and owned by the definer, and every accessor must prove who owns the table it reads, because `pmis_app` can create a temp table of the same name first (a trust decision that has to be right in every function); (2) a temp table makes every query that reads it parallel-restricted, adds catalog rows per connection and `ON COMMIT DELETE ROWS` work per transaction; (3) it fits a connection pooler in transaction mode less simply than a setting does. A MAC check has one failure mode (the context is void, so nothing is visible) and no state to keep in step. Cost: one HMAC and one primary-key lookup per verification, which the planner pays once per statement (below).
     - **Accessors (all SECURITY DEFINER, owner `pmis_definer`, PUBLIC revoked):** `app_ctx()` (the verified context or NULL), `app_ctx_user()`, `app_ctx_rset()` (the region set as an array: NULL no context, `{}` none, `{-1}` all), `app_ctx_regions()`, `app_ctx_is_admin()`, `app_ctx_stepup()`, `app_ctx_on_behalf()`, `app_ctx_on_behalf_user()`, `app_ctx_via()`, `app_ctx_get(name)`. Without a valid context the actor is NULL, the region set is empty (no row is visible, no write passes a policy) and the step-up is false.
     - **Performance.** The planner does not inline a SQL function whose body holds a sub-SELECT, so a policy that calls `app_region_check(region_id)` would verify the context once per row (the first build took 3 to 4 s on the 1000-site dashboard, over the 2 s budget). The migration therefore rewrites the 139 policies of 44 tables that call `app_region_check`, `app_region_read`, `app_region_write`, `app_regions_check`, `app_has_session`, `app_is_full_access` or `app_actor()` to carry the expression itself, over `(SELECT app_ctx_rset())`, which has no outer reference: the planner makes it an InitPlan, so the verification runs once per statement. The functions keep their names and give the same answers for code that calls them directly (about 40 microseconds a call). A later migration should write its policies in the same form. Measurements are in CHANGELOG entry 97.
     - **Everything that read a plain setting now reads the context:** `app_actor` and the functions that compared `app.user_id` with a parameter (the `auth_*` self guards, `idm_self_actor`, `idm_request_email_change`, `idm_cancel_email_change`, `idm_set_employee_id`, `admin_repoint_sla`, `admin_add_task_to_open_sites`), `log_ctx` (ip, user agent, request id, session, sign-in method, MFA, step-up, device, job name, via) and `wf_audit`/`reg_audit` (via). `app.via` stays a label hint of the screen (button, drag, bulk) that `app_ctx_via` accepts when the signed value is `manual`; it never decides a right. `optical_fiber_legacy_to_drafts` cleared `app.user_id` for one insert; it now calls `app_ctx_pause` (a MAC-protected token that only definer code can set). `levels_convert_two` and `permit_drafts_recheck` still call `set_config('app.region_ids', '*')`; `pmis_app` cannot run them and they are migration-time functions.
     - **The one exception.** A session whose login role is a member of `pmis_migrator` (migrations, seeds, fixtures, the superuser) and not a non-superuser member of `pmis_app` still has its plain `app.user_id` and `app.region_ids` honoured (`app_ctx_legacy`, decided on `session_user`, which `SET ROLE` cannot change). Those sessions already own the tables. `pmis_app` never reaches this path (the preflight of the security suite checks that it is not a member of `pmis_migrator`).
     - **API.** One helper (`apps/api/src/db/session-context.ts`, called through `applyContext` in `logs/context.ts`) reads `txid_current()` in the transaction, signs and calls `app_begin` as the first statement. The request interceptor, the sign-in and pending sign-in transactions, the dashboard side read, the zip and log-export jobs, the integrity check, the mail worker, the job runner and the session-expiry log all use it. A job with no user begins a user-less context, so it gets no actor and no region, as before. The dashboard side read begins the same context for the same user in its own transaction.
     - **Tests.** `tests/db-security/cases/C3_session_context.sql` (forged `app.region_ids`, forged `app.user_id` naming an admin, forged step-up and audit labels, a tampered `app.ctx` or `app.ctx_mac`, a MAC copied from another transaction, a temp table, a replayed signature, an expired and a future `issued_at`, a wrong key, disabled, deleted and unknown users, a foreign delegation, the key table and the key functions closed to `pmis_app`); RL-02 and RL-03 pass. The suite runner signs the legitimate contexts of `@actor` with the test key and builds the actor's assignments so that the derived regions are the ones `@region` names.
   - **Mechanism: a verified session context.**
     - The API calls `app_begin(p_user uuid, p_on_behalf uuid, p_issued_at timestamptz, p_sig bytea)` once per transaction. The function is SECURITY DEFINER and owned by `pmis_definer`.
     - `p_sig` is HMAC-SHA256 over (user, on_behalf, issued_at, `txid_current()`), keyed with a secret that only the API process holds (environment variable, rotated yearly).
     - The key is also stored in a table readable only by `pmis_definer`.
     - The function checks the signature and that `issued_at` is no older than 30 s. It then **derives everything from data**: the user's status, region sets per module (item 3), admin membership and active delegations.
     - It writes the result into a `TEMP … ON COMMIT DELETE ROWS` table that the definer creates and owns. `pmis_app` has no privilege on that table, so it cannot forge it.
   - **What reads the context.**
     - RLS predicates, the resolvers and the admin functions read the context through STABLE definer accessors (`app_ctx_user()`, `app_ctx_regions(module)`, `app_ctx_is_admin()`, `app_ctx_on_behalf()`), wrapped as `(SELECT …)` so they are evaluated once per statement.
     - `app.region_ids` and `app.user_id` stop being trusted. `app_is_full_access()` becomes "context says admin with all regions".
     - `app_actor_is_admin(action)` and the `idm_*` functions (item 7) read the actor from `app_ctx_user()` instead of `app.user_id`. Their checks stay the same; only the source of the actor identity changes.
     - With no valid context, the database returns no rows.
   - **What it closes and what it does not.**
     - It closes SQL injection and any SQL issued as `pmis_app` without the key: such SQL cannot become another user, widen regions, or call admin paths.
     - It does **not** close a fully compromised API process, which holds the key. Detection then relies on the hash-chained audit log (ADR 0006) and on the email sent for every change to admins or delegations.
     - The worker uses the same mechanism under the identity of the user who queued the job, or under a system identity whose rights are fixed in data.
   - **Cost.**
     - One extra round trip per transaction (HMAC check and a few indexed lookups, well under 1 ms).
     - One DB PR to rewrite the policies of 0003 and 0007 and the three admin functions, plus one API PR: a Prisma `$extends` wrapper that runs every request in an interactive transaction starting with `app_begin`. The wrapper is needed anyway for `set_config(..., true)`.
     - Key handling, done by devops.
     - The RLS test suite must add forged-context tests.
     - Estimate: about 3 agent-days. That is cheaper than retrofitting after real data arrives.
   - Interim, until the PR merged: `$queryRawUnsafe` and `$executeRawUnsafe` are banned by lint. (Done: the ban stays as defence in depth.)
7. **DB defence in depth for the identity tables. Decided 2026-10-24 after the security review; database-engineer is implementing it.** The tables covered are `users`, `user_role_assignments` with `_regions`, `_modules` and `_profiles`, `groups`, `group_members`, `delegations`, `permission_profiles`, `permission_grants` and `field_permissions`.
   - **No direct writes.** `pmis_app` loses `INSERT`, `UPDATE` and `DELETE` on these tables and keeps `SELECT`. The only exception is self-service preferences (`locale`, `theme`), which go through `idm_set_preferences`.
   - **Every identity write goes through a SECURITY DEFINER `idm_*` function**: assign, update, end and copy assignments; group create, rename and members; delegate and revoke; user status and employee-ID link; profile save and grants; field rules. The database agent owns the final names, and the contract cites them per operation (`x-db-path`). Each function writes its own `audit_log` row in the same transaction.
   - **Checks inside the functions.** They are repeated as BEFORE triggers on the tables, so that a future grant cannot bypass them:
     1. **Admin and delegation status are recomputed from the tables**: an `active` member of `groups.is_system_admins`, or an active, unrevoked delegation that covers the action. No argument or session flag is trusted. The other admin paths (`admin_transfer_site_region`, `admin_repoint_sla`, `admin_add_task_to_open_sites`, workflow-version publish and migration from ADR 0010) use the same check through `app_actor_is_admin(action)` instead of a bare `*` session.
     2. **No self-beneficiary writes.** Nobody may create or widen their own assignment, profile link, group membership or delegation, or edit a profile they are linked to. The only exception is a System Admin acting without delegation, who already holds every right; that write is audited `privileged = true` and emailed to the other admins.
     3. **No grant above your own rights.** A delegate cannot grant level `admin`, the action `administer`, membership of System Admins, or any right outside their delegation.
     4. **No re-delegation.** Only a System Admin acting without `on_behalf_of` may delegate. CHECK `from_user_id <> to_user_id`, and the delegate may not be an admin.
     5. **At least one active admin.** A deferred constraint trigger refuses to commit when System Admins has no `active`, non-break-glass member.
     6. **Pending stays empty.** A `pending_assignment` user cannot be a group member or a matrix assignee.
     7. **No overlapping rows** for the same user and role/sub-role (an exclusion constraint, Q18).
   - **RLS on the identity tables.**
     - `users` and `group_members` are readable by any session with a region value.
     - `users.totp_secret_enc` is never granted to `pmis_app`.
     - The assignment tables and `delegations` are readable by their subject, by admins, and by holders of `users.view`.
   - **Remaining limit, recorded.** The functions learn *who* is acting from `app.user_id` (and `app.on_behalf_of`), which is still a plain session setting. SQL injected through `pmis_app` can set `app.user_id` to the id of a real admin and then pass every check above. The `idm_*` layer therefore closes API logic bugs (a missing guard, a wrong id in a request body) and direct table writes. It does not close SQL injection or a compromised app role. Item 6 closes it (implemented in migration 0069): `app.user_id` is no longer read; the verified context replaces it. The compensating controls below stay as defence in depth:
     - the lint ban on raw unsafe queries;
     - the hash-chained audit log (ADR 0006);
     - an email to all admins on every change to System Admins membership or delegations;
     - synthetic data only.
8. **Resolver guard.** The resolvers keep their own guard (`app_assert_self_or_admin`), switched to the verified context.
9. **Assignment `team` (CW/TE/both)** stays on the assignment row, as in the schema. The person page shows the union. To confirm: AU-03 speaks of the user's team.

## Consequences
- Identity writes become function calls, not Prisma model writes. They are low-volume and the most sensitive writes in the system.
- The interim period, before item 6 merges, is acceptable only with synthetic data.
- Module-aware region sets remove over-exposure across modules, at the cost of one resolver call per transaction, cached in the context table.
- Every guard needs a negative test that connects as `pmis_app`, including forged `set_config` attempts.

## Amendment 2026-11-05 (Q473, migration 0071): the region of a site
- `admin_transfer_site_region` is dropped. The region (and the cluster) of a site changes only through an approved Change Control proposal (`site.region`, `site.cluster`), proposed and approved by a **System Admin** (`app_actor_is_system_admin()`, not a delegate): they decide who can see the site. The trigger `sites_region_immutable` still refuses any other change; `pmis_app` has no update right on `sites.region_id`, `cluster_id`, `site_code`, `name`, `name_ar`, `latitude` or `longitude`.
- Lines above that name `admin_transfer_site_region` describe the state before this amendment.

