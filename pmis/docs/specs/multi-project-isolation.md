# Spec: Multi Project isolation (migrations 9432 and 9445, contract 0.15.9445)

Date: 2026-12-08. Part of m205. Builds on the project foundation (2640), membership (7226) and the projects read scope (9183).

## Goal

Let an administrator make each project private to its members at the database level. Off by default: nothing changes on deploy.

## The switch

`multi_project.config.isolation` (boolean, default false; migration 9445 adds it to `multi_project_json` and `admin_save_multi_project`). It takes effect only
while `enabled` is on too. Saving without the key keeps the current value; a non-boolean is refused. Settings > Screens > Projects shows it (off), with the limits below.

## Policies (migration 9432)

Restrictive policies named `project_isolation` (FOR ALL, USING and WITH CHECK), so they only narrow the existing region policies:

- `sites`: visible and writable when the switch is off, or the session is the seed path, or a background job context, or `project_id` is null, or the caller is a System Admin, or a member of the project.
- Every other ordinary table in `public` with row-level security and a uuid `site_id` column (found when the migration runs): the same test through the row's site.

The three helpers (`app_project_isolation_on`, `app_project_visible`, `app_site_project_visible`) are owned by `pmis_definer` (BYPASSRLS, no recursion) and do not call
`app_is_seeding()`: inside a definer function that test is always true. The seed path is tested in the policy expression, where `current_user` is the caller.
EXECUTE stays with PUBLIC like `app_actor()`. The helper reads `multi_project.config` and fails closed on the `isolation` key: absent means off (the default), a boolean means what it says, and any other value that is present (a bad manual edit) means on, so a mistake can only tighten access; it never raises inside a query. `enabled` must be the boolean true. By design a non-boolean master switch means off, and a non-boolean `isolation` key means on.
Migrations 9432 and 9445 change no role, grant, existing policy or function signature.

The stacked 9183 commit of the same pull request does revoke INSERT, UPDATE, DELETE and TRUNCATE on `projects` and `project_members` (migration and `app_grants.sql`); in `app_grants.sql` that line names `sham_app, pmis_app`.
The role guards in 9432 name `pmis_definer`.

Isolation follows membership (all projects a person belongs to), not the project chosen in the switcher; the switcher stays a convenience (`project_members.is_default`),
so the signed session context (`app_begin`) is untouched.

## Stated limits

- Definer doors keep their own caller rules; since migration 202701021830 (EXC-2488) a door that reads or writes a site/project-bound row must also call `app_project_isolation_require_site(uuid)` / `app_project_isolation_require_project(uuid)` first (no-op while isolation is off, refusal for a non-member while on), enforced for new doors by `tools/checks/check-project-isolation.mjs`. `definer_project_isolation_report()` inventories the existing doors and their guard state.
- Sites with no project are visible to everyone while isolation is on.
- A member can un-assign a site of theirs (set `project_id` to null); moving it to a project they do not belong to is refused.
- `projects` and `project_members` are excluded (9183 already limits them).
- Background jobs are exempt (owner decision EXC-M205-JOB-EXEMPT, job context only): a verified session context with no person, via `job` and a job name sees every site while isolation is on (`app_project_job_context()`). A session that names a person is never a job here, and a job context without a name does not count.
- Tables bound by neither a uuid `site_id` nor a uuid `project_id` are not covered; both bindings are covered since 202701021830, which re-applies the policy to every current table and forces RLS where a permissive policy exists.

## New site-bound tables

A new RLS table with a uuid `site_id` or `project_id` column needs the `project_isolation` policy: call `SELECT public.project_isolation_sweep();` at the end of its migration (or create the restrictive policy directly). `tools/checks/check-project-isolation.mjs` and `apps/api/test/project-isolation.test.ts` fail when such a table lacks it.

## Later

Performance: compute the visible project ids once per statement (an InitPlan) instead of one helper call per row.

- The isolation switch itself can only be changed by a System Admin. A settings delegation can save the other Multi Project keys but gets a permission error if it changes `isolation`. A site id that points at no site is not visible while isolation is on.
- SECURITY DEFINER doors (BYPASSRLS) are isolated through the require-site/require-project guard above; doors written before 202701021830 are inventoried by `definer_project_isolation_report()` and take the guard when next touched.
