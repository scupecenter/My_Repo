# Spec and plan: "ask an authorized uploader" mode of the imports upload policy (built)

Stacked on #1486 (`valid_rows_only`, migration 1410). Owner request relayed by main on 2026-12-04. Supersedes the spec-only PR #2898, whose "held uploads" table was dropped in favour of the synchronous design below (no new table, so no data-reset decision).

## Overlap
Merged: #456, #457 (`enforce`, `accept_incomplete`, migration 0492). Open: #1486 (`valid_rows_only`). This change adds one value to the same setting `imports.upload_policy`: `ask_authorized_uploader`. No second setting, audit path or per-type override.

## Behaviour
- Under `ask_authorized_uploader`, applying a file whose sites are workflow-locked is not done silently. The apply answers 409 `invalid_transition` with `needs: accept_locked_sites`, `locked_sites`, `count`, `run_id`.
- The apply dialog shows the locked sites and a confirm box. Ticked, the apply is sent again with `accept_locked_sites: true`. The server then opens the locked sites through the existing unlock door (`openRunSites`): reason, step-up and an audit row per site.
- A person without the unlock right gets 403 with "Only an authorized uploader can open these sites. Ask one to apply this file." The ask is thus a person-to-person step; nothing is applied by the one who lacks the right.
- "Authorized uploader" = the holders of the existing import apply and site unlock right. No new role, permission key or table access.
- Other policies are unchanged. The `mi_apply_run` path is untouched.

## Decisions
1. Allowed list: `enforce | accept_incomplete | valid_rows_only | ask_authorized_uploader`; unknown reads as `enforce`; default `enforce`.
2. Changing the value stays audited with before, after, who and a required reason.
3. Migration 2773 (db/sql copy byte-identical) replaces the three policy functions with the four-value list and grants EXECUTE.
4. Contract: enum values and `accept_locked_sites` added to `MasterImportApplyRequest`; the contract version is not bumped here.

## Held for the owner
Whether "authorized uploader" should be a separate right. Built as the existing right until the owner says otherwise.

## Tests
API (DB integration): setting accepts the value, 409 with the locked sites, apply with `accept_locked_sites` opens them with audit. Web: Settings offers four modes and saves the fourth; the apply dialog shows the locked sites and re-sends with `accept_locked_sites`.
