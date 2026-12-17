# C5-16 — Paste-names extensions: multi-column tables + save paste lists as templates (migration 10563, contract 0.15.10563)

## 1. Accepting pasted multi-column tables (take the first column only, with a notice)

When a table is pasted (tab-separated, as Excel copies it), the new pure module
`lib/pasteColumns.ts` reduces it to one column **before** the M5-8 parser sees it —
the parser splits tabs into separate names, so without this step a row "Name, Role,
Site" would stage the role and the site as names too.

- `splitPastedColumns(text, column = 0)`: `{ text, columns, column, multi, dropped }`.
  `columns` is the most columns found on any one row; `multi` is true when any row
  carried more than one; `dropped` counts rows with no value in the chosen column.
  Single-column rows pass through unchanged. The 500-name limit from M5-8 stays.
- The preview shows the notice "First column only, of N columns" and lets the person
  pick another column from the preview instead of the first.

## 2. Saving paste lists as templates

- "Save as template" in the paste preview stores the shown list under a name, per
  person, in the independent table `paste_templates` (id, user_id, kind, name, names,
  version, timestamps; unique per person + kind + name). The store is independent of
  the record templates (#3201/M5-3) because a paste list is names, not field values.
- Limits, declared: at most **20 templates per person**, at most **500 names per
  template** (the same cap as a paste). The 21st save answers 422. Team sharing is a
  later named item, not built here.
- API: `GET /paste-templates` (list, newest first), `POST /paste-templates`
  (save; same name + kind replaces the names and bumps the version), `DELETE
  /paste-templates/{id}` (404 when it is not the caller's). SQL: `paste_templates_list()`,
  `paste_template_save(kind, name, names)`, `paste_template_delete(id)`.
- Web: `PasteTemplates` in IntakeReview (after the preview): a name field + save,
  the current kind's templates with load (fills the paste box again — the preview
  parses it as usual) and delete.

## Wiring into IntakeReview (merge-time step, exact anchors in M5-8's IntakeReview)

M5-8's `IntakeReview.tsx` is not on main yet, so this PR carries the module, the API,
the component and the contracts, and the mount lands on M5-8:

```tsx
import { splitPastedColumns } from '@/lib/pasteColumns';
import { PasteTemplates } from '@/components/PasteTemplates';
...
const [column, setColumn] = useState(0);
const columns = useMemo(() => splitPastedColumns(names, column), [names, column]);
const parsed = useMemo(() => parsePastedNames(columns.text, kind, cap), [columns, kind, cap]);
```

- In the preview (after the paste-count line): `{columns.multi && <p data-testid="intake-paste-first-column">{t('tmap.paste_first_column', { columns: columns.columns })}</p>}` plus a column `<select>` (options 0..columns.columns − 1; on change `setColumn` + `setPreview(null)`).
- After the preview `</div>`: `<PasteTemplates names={shown} kind={kind} onLoad={(ns) => { setNames(ns.join('\n')); setPreview(null); }} />`.
- The paste box `onChange` also resets the column (`setColumn(0)`) with `setPreview(null)`.

## Tests

- `pasteColumns.test.ts`: single-column unchanged; first column + column count; picking
  another column; rows with no value in the chosen column are dropped and counted.
- API `paste-templates.test.ts`: 401; save + list + replace on the same name + delete;
  per-person isolation; bad kind / empty name / empty list / 501 names → 422; the 21st
  template → 422 and a freed slot after a delete.
- Web `pasteTemplates.test.tsx`: only the current kind's templates shown; saving the
  preview list under a name; load fills the paste box; delete; an empty preview cannot save.

## Stacking

Branches from main. **Merge after M5-8** (the parser and the preview this extends).
