# Plan note for PR #1979: R3-C: contacts and leases links, rent terms (3720)

Extracted from the diff against `feat/final-r4-contacts-merge`. It adds no scope. Spec note: `specs/pr-1979-r3-c-contacts-and-leases-links-rent-term.md`.

## Steps
1. Review the changed code listed in the spec note (20 runtime file(s), 10 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/final-r4-contacts-merge`).

## Rollback
Revert the PR. The migration 1140_site_contacts.sql, 1142_stakeholder_directory_register.sql, 1143_site_leases_register.sql, 3720_contacts_leases_links.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
