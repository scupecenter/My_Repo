# Template gallery (FT-40): shared starter record templates

Source: master row FT-40, "template gallery (starter records)". No further spec; default reading stated here (owner rule: decide by the safest, most complete reading).

## Default reading
The gallery is a shared, admin-curated list of starter record templates next to the personal record templates (0.15.621, migration 0741): an entry is a named starter for one register (titles and descriptions in English and Arabic, an optional record type, and the plain field values a personal template can keep). Using an entry fills a new-record form; nothing is saved until the person submits, so every right, field rule and value check of the normal create applies, and the approval chain is unchanged. This matches the system's prefill principle (0.15.731: a convenience of the screen, never applied by the server).

## What exists (reused)
- Personal record templates: table `user_record_templates`, doors `record_tpl_list/save/archive`, the record form's "Start from" bar (RecordTemplateBar), the mock patterns.
- The settings single-door pattern of media.gallery (normaliser, guarded key triggers, audited admin_set with reason, step-up, If-Match).

## What changes
- Migration 8074: setting `templates.gallery` (one row, at most 60 entries, codes unique, values at most 20 KB each) with `tpl_gallery_normalize`, `tpl_gallery_state` (disabled entries only for who may edit) and `admin_set_tpl_gallery` (audited `templates_gallery_update`); guarded-key triggers; no new table, no permission key, no new grant.
- API (0.15.8074): `GET`/`PUT /record-templates/gallery` (`getRecordTemplateGallery`, `setRecordTemplateGallery`).
- Web: a Gallery tab in Data entry > Templates (browse, Use -> the register's new-record form filled through `?record=new&gallery=<code>`; management inline for who may edit: add, edit, hide/show, remove, with a reason); the record form's "Start from" gains the gallery group. EN and AR strings.

## Limits
- No automatic creation: the server never writes a record for a gallery entry.
- Entries are switched off, never deleted from history; the audit keeps every change.
- No external activation; the feature needs nothing outside the system.
