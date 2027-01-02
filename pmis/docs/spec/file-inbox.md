# File inbox (DI-7)

A spreadsheet file whose layout is not ours is read, its tables are classified, and the names are put in the review queue of the data intake (DI-3). A plan is shown first; nothing is stored until it is confirmed.

## The setting

`imports.inbox` = {`enabled`, `min_score`, `max_file_mb`, `max_tables`, `max_rows`, `rules`} (migration 10032, mirror `db/sql/202701021437_file_inbox.sql`).

| Field | Range | Default |
| --- | --- | --- |
| `enabled` | on / off | off |
| `min_score` | 1 to 10 | 2 |
| `max_file_mb` | 1 to 5 MB | 5 |
| `max_tables` | 1 to 20 | 20 |
| `max_rows` | 100 to 10000 | 5000 |
| `rules` | 1 to 20, one rule per kind | five rules (below) |

Changed only through `admin_set_imports_inbox` (a System Admin or an all-regions delegate of `settings` edit, a reason, If-Match, audited as `imports_inbox_update`). Read by every signed-in user (`imports_inbox_json`, contract 0.15.10032). A missing or wrong value reads as the defaults. No table, no permission change.

The default rules (a rule is {`kind`, `words`} — the header words that make a table that kind, in English and Arabic):

- site: site, site id, site name, الموقع, اسم الموقع, رمز الموقع
- contractor: contractor, contractor name, المقاول, اسم المقاول, الشركة
- user: user, person, employee, email, المستخدم, الموظف, اسم الموظف, البريد
- demand: demand, demand name, الطلب, اسم الطلب
- project: project, project name, المشروع, اسم المشروع

## How a table is classified (R5-17, R5-18, R5-20)

The file is read by the free-layout reader (DI-6, `readFreeLayout`) with the limits of the setting. Each table scores per column: the best matching word of a rule counts — an exact header word is 3, a header that contains a word is 2. The kind with the highest score wins; a table that scores the same for two kinds is the earlier kind in the fixed order **site, contractor, user, demand, project** (R5-18 + P5-3). The plan shows the score and the chosen kind.

Arabic headings are normalised before matching (R5-20): Arabic letter forms to one form, diacritics and the tatweel out, spaces and punctuation out — so `اسم الموقع`, `اسمُ الموقِع` and `اسم_الموقع` are the same word. The normalisation mirrors `alias_norm` for headings; the database stays the authority for names.

A table is skipped with a reason when:

- `no_rule_matched` — no rule scored anything;
- `below_min_score` — the best score is below `min_score`;
- `no_name_column` — the table has no text column to take names from;
- `no_values` — the name column holds no names (after de-duplication).

The name column is the text column with the most filled values (a mixed column when there is no text column). Names are de-duplicated across the tables of one file before display (per kind, first occurrence wins) (R5-19). A name longer than 200 characters cannot be staged (the queue takes 200) and is dropped, counted as `skipped_long`.

## Safety limits (R5-19)

The largest file (`max_file_mb`, 1 to 5 MB), the most tables per file (`max_tables`) and the most rows per table (`max_rows`) are all visible settings, not hidden constants. Only `.xlsx` files are accepted (`guardXlsx`: no macros, no embedded objects, no external links, no zip bomb). The upload transport itself refuses files above 5 MB before the setting is read, so the setting works inside that ceiling. Storing puts names in the queue in calls of 500 (the queue takes 500 per call), one batch per file: `inbox/<file name>`.

## The endpoints

- `POST /import-intake/inbox` (multipart `.xlsx`, `dry=1` shows the plan only): the plan, and what storing put in the queue. A plan writes nothing and is allowed while the inbox is off; storing needs the inbox on (422 otherwise) and needs `templates` view. A file larger than the setting is refused (413); a file that is not an `.xlsx` is refused (422).
- `GET` / `PUT /settings/imports/inbox`: the setting (Settings > Imports).

The web shows the plan in the review queue page (Settings > Template mapping): the sheet, the score and the chosen kind (or why the table is skipped), and the names. Storing puts the site, contractor and user names in the queue and refreshes it. The rules and limits are edited in Settings > Imports, with a restore-defaults button (it fills the form with the defaults; saving still needs a reason).

## Audit (R5-21)

When the inbox stores names it writes one audit row: action `inbox_stored`, entity `import`, entity id the file name, reason `inbox stored N names from file X` (the file name only, no content). The per-kind staging itself is audited by `intake_stage` (`intake.stage`).

## PMO kinds (P5-3)

The rules recognise the PMO kinds **demand** and **project**, and the plan shows their tables with score and names — but their names are **not** staged: demand intake (PMO-02) is not built yet, so there is no queue for them. Their plan row says so. When demand intake lands, its staging takes the demand tables of the plan; project tables follow the same queue once a project intake exists. No new queue is invented here.

## Out of scope

Email is not an inbox source in this build: a mailbox needs a separate security review (D5-13, deferred to a later stage). The inbox reads files a person uploads; it never reads a mailbox.
