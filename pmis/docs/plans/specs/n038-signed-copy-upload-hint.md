# N-038 part 3: the signed-copy upload hint

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

## What it does
In Library > Forms, after a document is generated, the dialog has "Upload the signed copy". Under the buttons it now shows one line: `Allowed: PDF, PNG, JPG, up to 20 MB.` The types and the size come from the document slot of the task (`GET /tasks/{id}/slots`: `formats`, `max_size_mb`), the same limits the server checks. Until the slot is read, the line shows the browser's own list (PDF, PNG, JPG, JPEG) and 20 MB.
When the document type needs a signed copy (`needs_signature` of the archive row, set in Settings > Documents > Archive marks), a second sentence says so: sign the printed copy, then upload it here.

## What it does not do
No API, migration, contract or permission change. The upload checks are unchanged. The hint only informs.

## Tests
`pages/library.test.tsx`: the hint is shown after generating and names the types and the size. EN and AR strings (`lib.upload_hint`, `lib.signed_needed`); the i18n parity test covers them.

القيود قبل الرفع: يعرض مربع إنشاء المستند الأنواع المسموحة والحد الأقصى للحجم بجانب رفع النسخة الموقعة، وعندما يتطلب نوع المستند نسخة موقعة يذكر ذلك. لا تغيير في الواجهة البرمجية ولا في الصلاحيات.

## Done (verified 2026-12-09)

- Hint (allowed types, size limit, signed-copy note) in pages/library/Forms.tsx line 112 (testid lib-upload-hint)
- covered by library.test.tsx
