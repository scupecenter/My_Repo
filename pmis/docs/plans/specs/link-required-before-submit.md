# Per-link "required before submit" (R-b)

Migration 2090 (mirror `db/sql/2090_link_required_before_submit.sql`). Additive: one column with a default, one trigger, the two catalogue functions of 712 replaced with one key added. No new table, no table grant, no permission change, nothing deleted.

Problem: a link between registers can be checked when a value is typed (`enforce`), but a record can still be submitted with the link empty. Some registers need the link before the record goes to review.

Change:
- `register_links.required_before_submit` (default false, every link starts off). Set per link in Settings > Register links (a new switch beside "Check on save"; same reason, If-Match and audit as the other switches; EN and AR labels).
- When on for an active link, a record of that register cannot leave Entry (be submitted) while the link field is empty. Saving a draft with the link empty stays allowed. The refusal is the usual 422 `validation_failed` with code `link_required` on `/data/<field>`.
- The rule is a BEFORE UPDATE OF state trigger on `register_records`, acting only on the move out of Entry to a state other than voided, so the screen, the API and a file upload (which submits through the same transition) meet the same rule. A row of a file that fails it is reported as a failed row, as for any other refusal.
- Seeding is skipped (`app_is_seeding`). Existing records are not touched; only a later submit is checked.

Reuses: the link catalogue and its audited door (712), the link declaration (408), the validation error shape (`reg_err_item`, `wf_err`). No new mechanism.

Rollout: nothing changes until an admin switches a link on. A historical direct approval moves a record out of Entry, so it meets the rule too once the switch is on.

Tests: `link-catalogue.test.ts` (default off, switch on and off, audit), `registerLinksRequired.test.tsx` (the switch). The trigger itself is covered only by CI.
