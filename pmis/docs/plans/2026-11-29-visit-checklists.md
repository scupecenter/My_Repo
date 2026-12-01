# Visit checklists with a photo per item (N-075)

Status: built, draft PR. Migration 1507 (db/sql 1507), contract 0.15.1507, on the field forms of migration 1506 (the field forms base is part of this PR).

## What it does
A new field type `check` for the form templates (Settings, Screens, Field forms): a tick-list item with a photo setting (none, optional, required when ticked). In Field mode the person ticks the items and takes a photo per item; the photos are made small on the device (JPEG, longest side 1024 px) and travel with the form in the offline outbox.

## What it does not do
No change to permissions, snags or the Quality photos. Old forms are unchanged (a field without a photo setting is "none").

## How
- Table field_form_photos (submission, field key, JPEG data URL up to 400000 characters, one per item). Door table like field_form_submissions: RLS, KEEP in data_reset_plan(), pmis_reset_owner grant; written by field_form_submit() (new p_photos), read by field_form_photo() with the region check.
- admin_set_field_forms accepts type check and the photo setting (check items only). field_forms_of_site returns photo_keys.
- API: checkAnswers reads a check item as ticked or not; checkPhotos refuses a photo on an item that takes none and demands the photo of a ticked item whose photo is required (422). GET /field-forms/{id}/photos/{key}.
- Web: FieldFormsPanel check item with photo capture and preview; FieldFormsSettings type and photo setting; outbox and sync carry the photos.

## Tests
Web (FieldChecklist.test.tsx), API (field-forms.test.ts, visit checklists), Playwright field-checklist.spec.ts (EN, AR, 390px).

## Checked against the approved proposal (B-179) and added
The proposal text: "Site visit and field checklist templates (tick-list per visit type: tower climb, power-on, handover) with photo per item, auto-fills evidence dots."
- Tick-list per visit type: a form kind of the field forms is one visit type (code, names, items); the admin adds one kind per visit type. Covered by migration 1506 and 1507.
- Photo per item: covered (setting none, optional, required when ticked).
- Evidence dots: added in this PR. Each sent form in the Forms tab of Field mode shows the standard evidence dot (`EvidenceDot`): green when every ticked item that takes a photo has it, yellow when only an optional photo is missing, red when a required one is missing. Computed on the device from the answers and the photo keys already returned (`lib/checklistEvidence.ts`); no new endpoint, table or permission.
- Not done on purpose: filling the document slots of a task from a checklist. Those slots have an approval flow of their own, so a checklist never counts as an approved document.
- Reused: the field forms base (1506) ported from the stacked PR, the evidence dot component, the Form templates checklist builder of N-067 stays as the printed route.
