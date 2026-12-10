# Visit checklists with a photo per item (N-075)

Status: rebuilt on main as one reduced PR (branch restore/visit-checklist-photos), on the offline field forms of migration 1496. Migration 4168 (db/sql 4168), contract 0.15.4168.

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
