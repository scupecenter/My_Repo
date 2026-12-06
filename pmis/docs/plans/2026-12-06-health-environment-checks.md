# GAP2-17: the environment checks on System health (2026-12-06)

## Gap
GET /health already answers whether the database is at the code's migration level, the document store is writable and the PDF engine exists. Settings > Data > System health showed only database, mail, integrity and jobs, so an admin could not see a half-installed environment (database behind the code, a failing store) without reading the raw door.

## Design (no migration, no contract change, no permission change)
- The health screen lists three more checks from the same answer: Database version (migrations), Document store (storage), PDF engine (pdf). A missing PDF engine or an untracked database is shown neutral, not as a fault (the contract says the engine is optional and a development database has no level). An older API that does not send a check shows it as Unknown.
- Read only, System Admin only, as before. Nothing is stored or sent.

## Tests
- `pages/settings/SystemHealth.test.tsx`: all seven checks show; PDF engine not installed is not a fault. i18n guards and eslint pass.

## Data reset
No new table.
