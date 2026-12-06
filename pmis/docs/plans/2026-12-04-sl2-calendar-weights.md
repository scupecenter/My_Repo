# SL-2: Calendar weekend and Weight sets on the shell bar

Status: built. Web only, no migration, no contract change. Stacked on the SL-2 catch-up branch.

## On the bar now
- Calendar: the weekend card is the page's one draft-then-save card (bar id `weekend`). Save and Discard move to the shell bar.
  Holiday add, edit, confirm, delete, import, the official-calendar confirmation and the reminder days stay audited one-step dialogs (no draft, so no bar row).
- Weight sets: a draft's Save and Discard move to the bar (id `weights`, mounted only while the set is a draft). Preview and Publish keep their own buttons and dialogs.
Audited reason dialog, If-Match version, UnsavedGuard and audit rows are unchanged. Outside the shell both keep their own buttons.

## Left out, with the reason
- DocumentLibrary: it has no page-level Save. Create and edit are reason dialogs that save a draft, then Publish is a separate dialog, so there is nothing honest to move.

## Tests
Shell test for the Calendar weekend card; existing weight-set test (edit, save, preview, publish) green.
