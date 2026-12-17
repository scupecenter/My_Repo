# Definer doors: the caller check on functions granted to the application role

Rule (the door rule): a SECURITY DEFINER function that the application role can EXECUTE must either
require a signed-in person (`public.app_actor()`) or the signed job context (`via = job` with a `job_name`),
or carry a `-- grant-gate:` comment in its body saying why no check applies (for example a pre-login
counter or a token-authenticated webhook). A bare session gets `insufficient_privilege`.

Migration 9487 (tighten only) closes the main-baseline gap of the definer-only audit (2026-12-09):

- `link_triggers_run` (0629) and `alert_rule_notify` (0342, latest body 3031): the standard door. The real
  caller signs: `JobsService` runs `link_triggers_run` through `JobRunsService.run('link_triggers', ...)`,
  which applies `jobContext` to the transaction.
- `email_in_receive` (0901): grant-gate comment; the inbound-mail webhook has no session and authenticates
  by the sha256 token match inside the function.

Bodies are patched in place on their stored text (never rebuilt from an old copy, so later changes to these functions survive); signatures, ownership and grants are unchanged apart from the check and the comment.
