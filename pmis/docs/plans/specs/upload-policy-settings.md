# Spec and plan: "ask an authorized uploader" mode of the imports upload policy

Status (checked against main 2026-12-09): 12 of 18 points executed, 6 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- The `ask_authorized_uploader` value of `imports.upload_policy` — not on main.
- The `import_held_uploads` table — not on main.
- Held-uploads API (list, accept, reject endpoints) — not on main.
- Held-uploads UI (fourth choice in Settings > Data > Imports, held-uploads list) — not on main.
- `valid_rows_only` (#1486, migration 1410) — not on main.
- The related test — not on main.

## Overlap check (done 2026-12-04, nothing duplicated)
The owner asked for an upload policy in Settings with three choices. Most of it exists or is already drafted under m005 (D49 part 3):
- Merged: #456 (last row wins for a record in a file twice) and #457 (`imports.upload_policy` with `enforce` and `accept_incomplete`, migration 0492, Settings > Data > Imports, audited, plus the missing-data indicator). Code: `imports-settings.service.ts`, `master-import.service.ts`, DB functions `imports_upload_policy_json` and `admin_set_imports_upload_policy`.
- Open draft: #1486 (`valid_rows_only` with a per-row skipped list, migration 1410) and its spec #1468.
- So "accept as is" is `accept_incomplete`, "enforce" is `enforce` (default, already so). This PR does not add a second setting, a second audit path, or a per-type override.

## What is new here
One more value of the same setting `imports.upload_policy`: `ask_authorized_uploader`.
- Under `enforce`, an upload with rows that would be refused is refused as a whole. Under `ask_authorized_uploader` the same upload is **held** instead: the file and the refusal report are kept, nothing is applied, and a request goes to an authorized uploader.
- The authorized uploader accepts the held upload under `accept_incomplete` rules (it applies, with the missing-data indicator from #457) or rejects it with a note. The requester sees the state: held, accepted, rejected.
- Per-upload, not per-setting: the setting says which behaviour applies when a file has problems; the decision belongs to the person asked.

## Decisions (safest and most complete, nothing dropped)
1. Reuse `imports.upload_policy`, `imports_upload_policy_json`, `admin_set_imports_upload_policy` and the same Settings screen. The new value is added to the allowed list. Unknown values keep reading as `enforce`. Default stays `enforce`.
2. Every change of the value stays audited with before, after, who and a required reason, through the existing path.
3. Order with #1486: this spec adds its value after `valid_rows_only` lands, or is rebased on it; the allowed list becomes `enforce | accept_incomplete | valid_rows_only | ask_authorized_uploader`. No file of #1486 is touched here.
4. "Authorized uploader" = the people who already hold the existing import apply right (the same grant that applies a Master import today). **Held for the owner:** no new role, permission key or table-access widening is added; if the owner wants a separate group, that is a permissions decision outside the standing coding rule.
5. A held upload does not expire silently: it shows in a "held uploads" list, and the requester can withdraw it. Retention of the held file follows the existing import staging rule.
6. Admin overrides stay as on main (owner answer 2026-11-04).

## Plan
1. Contract: add the value to the imports settings enum; add endpoints to list, accept and reject held uploads.
2. DB: new table `import_held_uploads` (import, requester, state, decided_by, decided_at, note); the migration and `db/sql` copy byte-identical; the new table needs a data-reset decision (transient, cleared on reset); EXECUTE grants on new functions per the standing rule.
3. API: `master-import.service.ts` holds instead of refusing in this mode; notification to the holders of the apply right.
4. Web: the fourth choice in Settings > Data > Imports; a held-uploads list; EN and AR strings.
5. Tests: held instead of refused; accept applies like `accept_incomplete`; reject discards; only holders can decide; audit rows; other modes unchanged.
6. Docs: customer doc, Arabic changelog fragment, HANDOVER row.

## Done (verified 2026-12-09)

- Base upload policy — merged: #456 (last row wins for a record appearing twice in a file) and #457 (`imports.upload_policy` with `enforce` and `accept_incomplete`, migration 0492, Settings > Data > Imports, audited, missing-data indicator).
- Code verified on main: `imports-settings.service.ts`, `master-import.service.ts`, DB functions `imports_upload_policy_json` and `admin_set_imports_upload_policy`.
