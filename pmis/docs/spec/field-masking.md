# Field masking

Companion to `docs/spec/bi-feed.md`. One masking list, shared by the AI context and the BI feed, in English and Arabic, off nothing (the sensitive fields ship masked ON) and managed in Settings like every other guarded setting.

## What it is
The setting `privacy.masked_fields` (migration 1843) names the fields that never leave the system through an external consumer:

```
{ "fields": [ { "field": "national_id", "scope": "ai" | "feed" | "both", "note_en": "…", "note_ar": "…" } ] }
```

- `scope` picks the consumers the field is withheld from: `ai` (the AI context), `feed` (the BI feed) or `both`.
- Masked means **omitted**, never a placeholder: the column and the row key disappear; no `***`, no `null` marker, nothing that hints a value existed.
- The known sensitive fields ship masked ON with scope `both`: `national_id`, `phone`, `email`, `address`, `salary`, `iban`.

## Where it lives
- Database: the row rides `settings` with the guarded triggers, the audit-log door `admin_set_masked_fields(jsonb, reason, expected_version)` (System Admin, a reason, an ETag version, an append-only audit row `masked_fields_update`) and the readers `masked_fields_cfg()` / `masked_fields_for(scope)` / `masked_fields_state()`.
- API: `MaskedFieldsService` reads and writes it; `GET/PUT /settings/masked-fields` serve the System Admin page with the standard ETag, step-up, reason and replay-refusal rules.
- Web: Settings > Data > Masked fields edits the list (add, remove, change a scope or a note) and saves with a reason.

## Who enforces it
The list is read at serve time, so a change applies to the very next read with no cache to flush:

- **BI feed**: `BiFeedService.rows` masks the columns and rows of every dataset; `BiFeedService.dictionary` drops the metrics whose code is masked for scope `feed`; the OData endpoint masks its three `source.read` sites (metadata, entity set, count).
- **AI context**: the AI side reads the same list through `masked_fields_for('ai')` / the same setting row - one list, one flag, no second copy to drift.

## Rules
- One list only; no per-dataset or per-role copies. A field masked for `feed` is omitted for every feed reader, owners included.
- The code adds no new permission key: the System Admin manages it like the other guarded settings (open owner question, see ai-field-masking.md).
- Field codes are lower snake case (`^[a-z][a-z0-9_]{0,59}$`), at most 200 entries, unique on `(field, scope)`.
- A field that does not exist in a dataset masks nothing there; the list is a ceiling, not a schema.
