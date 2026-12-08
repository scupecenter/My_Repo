# Spec: Multi Project isolation (migrations 9432 and 9433, contract 0.15.9433)

Date: 2026-12-08. Part of m205. Builds on the project foundation (2640), membership (7226) and the projects read scope (9183).

## Goal

Let an administrator make each project private to its members at the database level. Off by default: nothing changes on deploy.

## The switch

`multi_project.config.isolation` (boolean, default false; migration 9433 adds it to `multi_project_json` and `admin_save_multi_project`). It takes effect only
while `enabled` is on too. Saving without the key keeps the current value; a non-boolean is refused. Settings > Screens > Projects shows it (off), with the limits below.

## Policies (migration 9432)

Restrictive policies named `project_isolation` (FOR ALL, USING and WITH CHECK), so they only narrow the existing region policies:

- `sites`: visible and writable when the switch is off, or the session is the seed path, or a background job context, or `project_id` is null, or the caller is a System Admin, or a member of the project.
- Every other ordinary table in `public` with row-level security and a uuid `site_id` column (found when the migration runs): the same test through the row's site.

The three helpers (`app_project_isolation_on`, `app_project_visible`, `app_site_project_visible`) are owned by `pmis_definer` (BYPASSRLS, no recursion) and do not call
`app_is_seeding()`: inside a definer function that test is always true. The seed path is tested in the policy expression, where `current_user` is the caller.
EXECUTE stays with PUBLIC like `app_actor()`. The helper reads `multi_project.config` and fails closed on the `isolation` key: absent means off (the default), a boolean means what it says, and any other value that is present (a bad manual edit) means on, so a mistake can only tighten access; it never raises inside a query. `enabled` must be the boolean true. By design a non-boolean master switch means off, and a non-boolean `isolation` key means on.
Migrations 9432 and 9433 change no role, grant, existing policy or function signature.

The stacked 9183 commit of the same pull request does revoke INSERT, UPDATE, DELETE and TRUNCATE on `projects` and `project_members` from `pmis_app` (migration and `app_grants.sql`).
While the database role rename (#3490) is open, that line names `pmis_app` only; the sweep that lands with #3490 makes it `sham_app, pmis_app`, as for the marketplace tables.
The role guards in 9432 (`pmis_definer`) use the old name, which #3490 keeps as an alias.

Isolation follows membership (all projects a person belongs to), not the project chosen in the switcher; the switcher stays a convenience (`project_members.is_default`),
so the signed session context (`app_begin`) is untouched.

## Stated limits

- Definer doors (dashboard, portfolio, reports: owner `pmis_definer`) keep their own rules and are not isolated.
- Sites with no project are visible to everyone while isolation is on.
- A member can un-assign a site of theirs (set `project_id` to null); moving it to a project they do not belong to is refused.
- `projects` and `project_members` are excluded (9183 already limits them).
- Background jobs are exempt (owner decision EXC-M205-JOB-EXEMPT, job context only): a verified session context with no person, via `job` and a job name sees every site while isolation is on (`app_project_job_context()`). A session that names a person is never a job here, and a job context without a name does not count.
- Tables without a `site_id` column are not covered.

## New site-bound tables

A new RLS table with a uuid `site_id` column needs a `project_isolation` policy (copy the 9432 expression: `NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)`, in USING and WITH CHECK, AS RESTRICTIVE).
`apps/api/test/project-isolation.test.ts` fails when such a table lacks it.

## Later

Performance: compute the visible project ids once per statement (an InitPlan) instead of one helper call per row.

- The isolation switch itself can only be changed by a System Admin. A settings delegation can save the other Multi Project keys but gets a permission error if it changes `isolation`. A site id that points at no site is not visible while isolation is on.
- SECURITY DEFINER doors (BYPASSRLS) are not isolated by this slice; they keep their own rules.
