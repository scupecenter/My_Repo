# Plan note for PR #1661: ENG-1: document expiry recipients on the REN-1 rule

Extracted from the diff against `feat/eng1-expiry-kinds`. It adds no scope. Spec note: `specs/pr-1661-eng-1-document-expiry-recipients-on-the-.md`.

## Steps
1. Review the changed code listed in the spec note (10 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`feat/eng1-expiry-kinds`).

## Rollback
Revert the PR. The migration 1610_document_expiry_recipients.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.
