# Definer doors: the caller check on functions granted to the application role

Rule (the door rule): a SECURITY DEFINER function that the application role can EXECUTE must either
require a signed-in person (`public.app_actor()`) or the signed job context (`via = job` with a `job_name`),
or carry a `-- grant-gate:` comment in its body saying why no check applies (for example a pre-login
counter or a token-authenticated webhook). A bare session gets `insufficient_privilege`.

Migration 9487 (tighten only) closes the main-baseline gap of the definer-only audit (2026-12-09):

- `link_triggers_run` (0629) and `alert_rule_notify` (0342, latest body 8202, nine arguments): the standard door. The real
  caller signs: `JobsService` runs `link_triggers_run` through `JobRunsService.run('link_triggers', ...)`,
  which applies `jobContext` to the transaction.
- `email_in_receive` (0901): grant-gate comment; the inbound-mail webhook has no session and authenticates
  by the sha256 token match inside the function.

Bodies are patched in place on their stored text (never rebuilt from an old copy, so later changes to these functions survive); signatures, ownership and grants are unchanged apart from the check and the comment.

Migration 9998 (tighten only) closes the 2026-12-18 Strix triage of the whole open backlog: 217 writing
SECURITY DEFINER functions whose latest definition (main and open carriers together) had no caller check.
It is numbered 9998 so it sorts last in lexicographic migration order (9999 defines no function) and patches each body in place on
its stored text, skipping a function whose carrier has not merged yet; merge it after the carriers that
define these functions. Doors by tier: `app_ctx_key_install`/`app_ctx_key_purge` are the migration/installer
session only (`app_ctx_legacy`), with EXECUTE revoked from PUBLIC, `sham_app` and `pmis_app` (re-tightened in
`db/sql/app_grants.sql` on every deployment); the authentication counters require the signed context to name
`p_user`; functions taking `p_actor`/`p_user` for the acting person require the signed context to name that
person (the signed job may deliver for them); user actions take the standard door above; internal, job and
notification producers and the pre-login or token doors (public form, download link, report embed, stakeholder
portal, external-channel accept, API-token use, SCIM, self registration) require a signed context
(`app_ctx()`, which only the API process can sign) or the migration session, because producers run inside
user, job and public transactions alike. EXECUTE is revoked from PUBLIC on every patched overload and
`pg_temp` leaves each touched function's `search_path`. The four LANGUAGE sql functions keep their language
and statement with `definer_door_guard` (an invoker helper, no writes) as their first statement.
`check-db-grants.mjs` recognises the `-- definer-door-patch:` list; a later redefinition without a check
flags the function again.

The same migration's reader section puts the door on the 110 suspected reader SECURITY DEFINER functions,
classified 46/23/41 by who legitimately calls them: 46 user read doors (a signed-in person or the signed
job), 23 producer doors and 41 signed internal helpers (a signed context); a bare session is refused,
EXECUTE is revoked from PUBLIC and `pg_temp` dropped on every patched overload.
`outbound_event_kinds` is the one documented exception (an IMMUTABLE constant list: PUBLIC only).
`push_due` is a producer door, so `PushService.sendDue` signs the `web_push` job context for it, exactly
as it already did for `push_mark`. `db/sql/app_grants.sql` re-tightens all 110 readers on every
deployment (it runs after every `migrate deploy`): a reader body that a later redefinition left without
the door is patched again in place, EXECUTE is revoked from PUBLIC and `pg_temp` is dropped, so a later
redefinition cannot re-open a reader. The seven readers defined by migrations 10300 and 10600
(`pmo_pack_versions_json`, `pmo_pack_version_json`, `pmo_pack_version_diff`, `pmo_pack_archive_json`,
`one_click_grant_json` as user doors; the internal `pmo_pack_setting_int`/`pmo_pack_setting_bool`
helpers as signed doors) are in the 110: 10300 and 10600 sort before 9998, so the patch reaches them.
