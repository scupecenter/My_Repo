# FT2-16: Knowledge base

Status: built in this PR (migration 8603, contract 0.15.8603). Source: Claude report 2, item FT2-16.

## What it does
The lessons of the Lessons Learned register read as a library, so a team can find what past work taught before it starts similar work.
- Screen `library/knowledge` (a tab in the Library): search text, category chips with counts, each lesson with its description, lesson, recommendation and where it was applied, "Load more", and a link to add a lesson in the register.
- A Lessons tab on each Site shows the lessons linked to that site.

## Rules
No new data. Lessons stay in the Lessons Learned register, with its module right, regions and row level security. The server checks the caller's `lessons_learned` view right and regions; a caller without them gets nothing. Only current, not voided records are read. By default only approved lessons show (Settings key below).

## API
`GET /knowledge/lessons?q&category&site_id&offset&limit`. The answer: `items`, `categories` (a count per `LessonCategory` list value), `total`, `truncated`, `page_size`. Bad input is a 422 with the path of each field.

## Settings (Settings > Data > System values > Knowledge)
`knowledge.page_size` (5 to 50, default 20) and `knowledge.only_approved` (default on), through the existing catalogue.

## Data
No table. Migration 8603 only adds two rows to `system_values_catalogue()`, patched in place. No grant, role, policy or permission key.

## Not in this slice
A menu entry (reached from the Library and the Site) and editing lessons here (done in the register).
# FT2-16: Knowledge base

Status: built in this PR (migration 8603, contract 0.15.8603). Source: agent report 2, item FT2-16.

## What it does
The lessons of the Lessons Learned register read as a library, so a team can find what past work taught before it starts similar work.
- Screen `library/knowledge` (a tab in the Library): search text, category chips with counts, each lesson with its description, lesson, recommendation and where it was applied, "Load more", and a link to add a lesson in the register.
- A Lessons tab on each Site shows the lessons linked to that site.

## Rules
No new data. Lessons stay in the Lessons Learned register, with its module right, regions and row level security. The server checks the caller's `lessons_learned` view right and regions; a caller without them gets nothing. Only current, not voided records are read. By default only approved lessons show (Settings key below).

## API
`GET /knowledge/lessons?q&category&site_id&offset&limit`. The answer: `items`, `categories` (a count per `LessonCategory` list value), `total`, `truncated`, `page_size`. Bad input is a 422 with the path of each field.

## Settings (Settings > Data > System values > Knowledge)
`knowledge.page_size` (5 to 50, default 20) and `knowledge.only_approved` (default on), through the existing catalogue.

## Data
No table. Migration 8603 only adds two rows to `system_values_catalogue()`, patched in place. No grant, role, policy or permission key.

## Not in this slice
A menu entry (reached from the Library and the Site) and editing lessons here (done in the register).
