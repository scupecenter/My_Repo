# m166: send reports to company contacts (draft spec, nothing built)

Status: draft for the owner's review. This PR changes only this doc. Scope relayed from the owner on 2026-12-01 13:23: only contacts that already exist in the register, behind a Settings switch that is off by default, every send audited.

## What exists today
- Mail door: every notification mail goes through `mail_enqueue_internal`, which calls `mail_policy_check(kind, address, mandatory)` (migration 0364, setting `mail.policy`, Settings > Mail policy, `mail-policy.service.ts`). An address is external when its domain is not in `internal_domains`; an external address is mailed only when the effective mode (global, or per kind) is `internal_external` and the security lock `block_public_sharing` is off. A refused mail is stored as suppressed with the reason `external_not_allowed`. This is what refuses external recipients today.
- Company contacts: `company_contacts` (migration 0745: name, role, phone, email, one primary, `is_active`), read and saved through `company_contacts_list` and `company_contact_save` (`contractors/company-records.service.ts`).
- Report outputs: `exports/weekly-pack.service.ts` (PDF through `PdfService`), master export and export schedules (`exports/*`) deliver to users and files, not to company contacts.

## Gap
A report cannot be addressed to a company contact. Their addresses are external, so the mail policy would suppress them, and no recipient list of "contacts" exists.

## Proposal (reuse only)
1. Setting `reports.company_contacts` (guarded setting, same pattern as `mail.policy`: reason, If-Match, audit by the database), `{ enabled: false }` by default. Admin edit only. While off, the recipient picker offers no contacts and the API refuses them with 409 `feature_off`.
2. Recipients: only rows of `company_contacts` that are active and have an email, chosen by id from the company the report is about. Free-typed addresses are never accepted. The send resolves each id to its address on the server at send time.
3. Mail policy stays the authority: a new notification kind `report_company_contact` in the existing kind catalogue. It is refused as `external_not_allowed` unless the owner sets that kind to `internal_external` in the Mail policy (and `block_public_sharing` is off). No bypass of `mail_policy_check` is added. The new switch and the mail policy must both allow a send.
4. Content: the report the sender could already generate and see for that company; it is rendered by the same shared print layout and rights as today. No attachment beyond the report. Amounts follow `fin_amounts_visible()` for the sender; nothing is added for the recipient.
5. Audit: one audit row per send (who, company, contact id, report, format, result), and the existing mail log row with the suppression reason when refused. The contact's address is stored as the mail log stores any recipient.
6. UI: on a company's report output menu, "Send to contact" appears only when the setting is on and the company has an active contact; a picker of its contacts, a confirm step showing the report name and the addresses, then the result.
7. Tests: switch off refuses; on but mail policy internal_only gives a suppressed mail with `external_not_allowed`; both on sends; a contact of another company or an inactive contact is refused; free-typed address refused; audit row present; EN/AR labels.

## Not covered
No new mail channel, no free-form recipients, no change to the mail policy rules, rights, RLS or grants. No tracking pixels or open receipts. No scheduling to contacts in the first cut (a later step on the same switch).

## Open questions for the owner
1. Is a send to a contact allowed to everyone who can open the report, or only users with a specific right?
2. Should the owner's confirm step show a preview of the PDF before sending?
3. Which reports are allowed to go to contacts first?

Connections to update when built: migration (setting, kind), openapi, relations map, HANDOVER, EN/AR keys, tests, `docs/ops` mail note, changelog fragment.
