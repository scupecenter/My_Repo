# N-075: field forms and visit checklists with a photo per item

Spec note for PR #1577, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-075: field forms and visit checklists with a photo per item
- Base branch: `main`
- Size: 41 files changed, 2620 insertions(+), 9 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1506_field_forms.sql, 1507_visit_checklists.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/field-forms (`apps/api/src/field-forms/field-forms.controller.ts`)
- PUT /settings/field-forms (`apps/api/src/field-forms/field-forms.controller.ts`)
- POST /sites/:siteId/field-forms (`apps/api/src/field-forms/field-forms.controller.ts`)
- GET /sites/:siteId/field-forms (`apps/api/src/field-forms/field-forms.controller.ts`)
- GET /field-forms/:id/photos/:key (`apps/api/src/field-forms/field-forms.controller.ts`)
- GET /field-forms/:id/signature (`apps/api/src/field-forms/field-forms.controller.ts`)

## Contract paths added
- /settings/field-forms
- /sites/{site_id}/field-forms
- /field-forms/{id}/photos/{key}
- /field-forms/{id}/signature

## Schema models added
- none

## Settings keys referenced
- settings.audited
- ffset.title
- ffset.note
- ffset.code
- ffset.name_en
- ffset.name_ar
- ffset.remove_form
- ffset.enabled_tip
- ffset.enabled
- ffset.signature_tip
- ffset.signature
- ffset.key
- ffset.label_en
- ffset.label_ar
- ffset.type
- ffset.required
- ffset.remove_field
- ffset.photo_tip
- ffset.photo
- ffset.options_hint
- ffset.options
- ffset.add_field
- ffset.add_form
- ffset.updated
- ffset.never
- ffset.readonly
- common.save
- ui.guard_settings
- ffset.confirm

## Strings added (key names)
- en (14): title, note, code, enabled, signature, key, type_text, options, add_form, updated, readonly, confirm, label, section_screens_field-forms
- ar (14): title, note, code, enabled, signature, key, type_text, options, add_form, updated, readonly, confirm, label, section_screens_field-forms

## Tests added
- checkAnswers (`apps/api/test/field-forms.test.ts`)
- needs the required field, refuses an unknown key, a wrong type and an unlisted choice (`apps/api/test/field-forms.test.ts`)
- GET and PUT /settings/field-forms (`apps/api/test/field-forms.test.ts`)
- every signed-in user reads the kinds; only an admin or an all-regions settings delegate edits, with If-Match and the step-up (`apps/api/test/field-forms.test.ts`)
- saves, audits and refuses the same values again (409) (`apps/api/test/field-forms.test.ts`)
- POST and GET /sites/:id/field-forms (`apps/api/test/field-forms.test.ts`)
- stores a signed form once: a replay with the same client_id returns the first row (`apps/api/test/field-forms.test.ts`)
- refuses a bad form: unknown code, missing signature or signer, a signature on an unsigned kind, a wrong answer, a bad image (`apps/api/test/field-forms.test.ts`)
- is for the view right of the site region, and the signature follows the same right (`apps/api/test/field-forms.test.ts`)
- visit checklists (1507) (`apps/api/test/field-forms.test.ts`)
- checkAnswers reads a check item as ticked or not (`apps/api/test/field-forms.test.ts`)
- saves a check item with a photo setting, refuses a photo setting on another type (`apps/api/test/field-forms.test.ts`)
- a ticked item with a required photo needs it; photos only on items that take one; the photo is stored and read in the region only (`apps/api/test/field-forms.test.ts`)
- visit checklist with a photo per item (${c.locale}, ${c.w}px) (`apps/web/e2e/field-checklist.spec.ts`)
- field forms follow their settings (${c.locale}, ${c.w}px) (`apps/web/e2e/field-forms.spec.ts`)
- checklistEvidence (`apps/web/src/lib/checklistEvidence.test.ts`)
- has no dot when no ticked item takes a photo (`apps/web/src/lib/checklistEvidence.test.ts`)
- is green when every ticked item that takes a photo has one (`apps/web/src/lib/checklistEvidence.test.ts`)
- is yellow when only an optional photo is missing (`apps/web/src/lib/checklistEvidence.test.ts`)
- is red when a required photo is missing (`apps/web/src/lib/checklistEvidence.test.ts`)
- ignores items that are not ticked (`apps/web/src/lib/checklistEvidence.test.ts`)
- formProblems for check items (`apps/web/src/pages/FieldChecklist.test.tsx`)
- a required tick must be ticked, and a ticked item with a required photo needs one (`apps/web/src/pages/FieldChecklist.test.tsx`)
- Checklist forms on the API (`apps/web/src/pages/FieldChecklist.test.tsx`)
- saves a check item with a photo setting, and refuses a photo setting on another type (`apps/web/src/pages/FieldChecklist.test.tsx`)
- a ticked item with a required photo needs it (422), a photo on an item that takes none is refused, and the photo is read back (`apps/web/src/pages/FieldChecklist.test.tsx`)
- Field forms panel with a checklist (`apps/web/src/pages/FieldChecklist.test.tsx`)
- shows the tick and asks for the photo of a ticked item before it queues (`apps/web/src/pages/FieldChecklist.test.tsx`)
- Settings > Screens > Field forms (`apps/web/src/pages/FieldForms.test.tsx`)
- lists the section, and saves a form with a field, a choice and a signature with a reason and a step-up (`apps/web/src/pages/FieldForms.test.tsx`)
- the server refuses a choice field with one option, and a duplicate field key (422) (`apps/web/src/pages/FieldForms.test.tsx`)
- the form rules of the Field screen (`apps/web/src/pages/FieldForms.test.tsx`)
- needs the required fields, a known choice and, for a signed kind, the drawing and the name (`apps/web/src/pages/FieldForms.test.tsx`)
- the signature pad (`apps/web/src/pages/FieldForms.test.tsx`)
- counts strokes, undoes and clears, and gives the PNG while something is drawn (`apps/web/src/pages/FieldForms.test.tsx`)
- Field forms panel and the queue (`apps/web/src/pages/FieldForms.test.tsx`)
- shows only enabled kinds, refuses an empty signed form, and queues the filled one with the signature (`apps/web/src/pages/FieldForms.test.tsx`)
- a queued form is sent with its action id, once: a replay returns the first row (`apps/web/src/pages/FieldForms.test.tsx`)
- an answer the form does not allow is refused by the server and the action needs attention (`apps/web/src/pages/FieldForms.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1506_field_forms/migration.sql`
- `apps/api/prisma/migrations/1507_visit_checklists/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/field-forms/field-forms.controller.ts`
- `apps/api/src/field-forms/field-forms.service.ts`
- `apps/web/src/api/fieldForms.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/FieldFormsPanel.tsx`
- `apps/web/src/components/SignaturePad.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/checklistEvidence.ts`
- `apps/web/src/lib/fieldOutbox.ts`
- `apps/web/src/lib/fieldSync.ts`
- `apps/web/src/lib/photoShrink.ts`
- `apps/web/src/lib/screenSettings.ts`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Field.tsx`
- `apps/web/src/pages/settings/FieldFormsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1506_field_forms.sql`
- `db/sql/1507_visit_checklists.sql`
Tests:
- `apps/api/test/field-forms.test.ts`
- `apps/web/e2e/field-checklist.spec.ts`
- `apps/web/e2e/field-forms.spec.ts`
- `apps/web/src/lib/checklistEvidence.test.ts`
- `apps/web/src/pages/FieldChecklist.test.tsx`
- `apps/web/src/pages/FieldForms.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-visit-checklists.md`
- `docs/customer/05-field-mode.md`
- `docs/customer/README.md`
- `docs/customer/visit-checklists.md`
- `docs/reference/relations-map.md`
