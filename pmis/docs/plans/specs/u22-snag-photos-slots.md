# U-22 steps 4 and 5: snag photos onto document slots; the gallery reads the slots

Spec of record: `docs/specs/u22-documents-unification.md` (step 4 snag photos, step 5 the media gallery switch). This file is the
working plan of migrations 4480 and 4481 (contract 0.15.4480 / 0.15.4481).

## Step 4 (4480): the snag photos of 0046 onto document slots

- A mirror document type per (snag type, shot type): code `snagphoto_<type code>_<shot slug>`, one published version, one `qc`
  placement. Created on demand by `u22_snag_doc_type_ensure(snag type, shot)`, so a type or a shot added later in Settings is
  mirrored on first use. The name is the snag type name plus the shot.
- One slot per (snag, shot type): no new owner column (the one-owner check of 0472 already allows zero owners, so a slot needs
  none of task, register record, daily plan row, status update or party). The slot carries the snag's site and region and names
  its snag and shot in `candidate_label` as `snag:<snag id>:<shot type>`; a partial unique index
  `document_slots_snag_label` on `(doc_type_id, candidate_label) WHERE candidate_label LIKE 'snag:%'` keeps it one.
- One slot file per photo: the file id IS the `snag_photos` id, `file_group_id` is the photo id too, one version. `is_current`
  is the photo being neither rejected nor `pending_evidence`; `capture_date` is the EXIF date. The sync trigger
  `z_u22_snag_photo_slot` on `snag_photos` mirrors exactly the writes the photo guard of 055 allows (withdraw, reject, the
  evidence decision) with an upsert, so the mirror can never drift ahead of the row.
- Copy first, nothing deleted: the backfill creates the slot and the file of every existing photo (id = photo id, so it runs
  once per row and is safe to re-run). The `snag_photos` row keeps every column - EXIF, GPS, geofence, review and evidence
  state - and stays the record.
- The blocking minimum reads the slots when the switch says so: `qc_snag_snap`'s photos count and `qc_transition_snag`'s
  minimum-photos and required-shot checks are patched in place (from `pg_get_functiondef`, the 055 text) to count the current,
  not-withdrawn slot files of the snag when `u22_snag_photos_file_from()` is `slots`; the row path is byte-kept.
- The guarded read switch `u22.snag_photos` (`GET`/`PUT /settings/snag-photos-storage`, operations `getSnagPhotosStorage` /
  `setSnagPhotosStorage`): `row` (default) or `slots`, System Admin or a delegation of `admin.settings` edit for all regions,
  a reason and If-Match, audited as `u22_snag_photos_read_update`; a plain database write of the key is refused (0072 guard).
  The photo download reads the slot file (the file id IS the photo id) when `slots` and answers 404 for a photo without one.
- No grant, role or permission change: the new functions are owned by the definer and granted to `pmis_app` like the 4034 set.

## Step 5 (4481): the media gallery reads the snag photos from the slots

- The gallery has no table of its own; it reads the owning tables live. The guarded switch `u22.media_gallery`
  (`GET`/`PUT /media/settings/snag-source`, operations `getMediaSnagSource` / `setMediaSnagSource`) picks where the snag
  branch takes the file facts from: `row` (default, the `snag_photos` row) or `slots` (the slot file,
  `JOIN document_files mf ON mf.id = p.id` - the file id IS the photo id, so a photo without its slot file is not listed).
  The review and evidence state, the rights check (Quality module, region, Documents grant) and the listing filters always
  come from the row. Same setter rules: reason, If-Match, audited as `u22_media_gallery_read_update`, the key is guarded.
- Dropping `snag_photos` after the mirror has run in production for a release is step 5's second half and is NOT in this
  change.

## Tests

`apps/api/test/snag-photos-u22.test.ts`: the mirror type and placement; insert -> slot + file (file id = photo id, no owner);
withdraw and reject mirrored; the blocking counts identical read from the rows and from the slots (incl. `pending_evidence`);
both flow functions of 055 carry the switch; the storage switch guarded, 422 on a bad value, If-Match 412, audited; the
download from the slot file and 404 on an unmirrored photo; the gallery lists the same photos under row and under slots and
hides an unmirrored photo under slots; the gallery switch guarded and validated; the new functions owned by the definer.
