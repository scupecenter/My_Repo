# One export door with a kind registry (U-07)

Status: built. No migration (kind values in code only), contract history 0.15.4231.

## The gap
Exports grew one door at a time: the Master export (`POST /exports/master`, 202 job), the documents zip
(`POST /exports/zip`), the audit-log and security-log exports (`POST /audit-log/exports`,
`POST /security-log/exports`), the media export (`POST /media/exports`), the dashboard export, the daily-plan
export, the weekly pack and the site pack (both already run inside the Master export), the error report of an
import run, and the answers export of an announcement. Each door has its own path shape, its own job list and
its own download route, so a caller has to know which screen started an export to find the job again.

## What was agreed
Unification item U-07 of the master list: one door `POST /exports {kind, format?, params?}` with a kind registry in
code (`apps/api/src/exports/kinds.ts`) and the existing services as the handlers; all async jobs stay in
`document_export_jobs`; the shared steps (permission check, the export owner checks of
`docs/spec/export-owner-checks.md`, the download locks, the export safety check, the audit row, the expiry, the
notify on done) live in one place. The checks are moved, not changed: no kind gets a weaker or a stronger check
than it has today, and no existing endpoint changes.

## Security verification (the check the proposal asked for)
Before building, every existing export door was read for the two protections the proposal names:

- Download locks: every export door already carries `@ExportAction` (the `disable_export` lock of
  `security/export-lock.ts`), and the test `apps/api/test/export-lock-coverage.test.ts` proves the list. The new
  door carries the same decorator and is added to that test.
- "DLP": in this codebase the export safety family is the export lock above, the download category locks
  (migration 0293), the per-kind permission and region checks inside each service, and the owner checks of
  `docs/spec/export-owner-checks.md`. (The string "DLP" elsewhere in the repo means the Defects Liability
  Period of the warranty part, not data-leak prevention.) Each kind keeps exactly the checks its service has
  today; the door adds nothing and removes nothing.

No door lacks a check the shared pipeline would add, so no security fix is hidden in this change and nothing
had to be escalated before pushing.

## What was built
- `apps/api/src/exports/kinds.ts`: the kind registry. Each entry names the key, the mode (`async` job or
  `sync` file), the label (en/ar), the formats, and the permission module the kind belongs to. The registry is
  pure data; the dispatch maps a key to the existing service.
- `apps/api/src/exports/export-door.service.ts`: the dispatch.
  - `start(auth, kind, format, params, idemKey, onStarted)` validates the kind against the registry and calls
    the existing handler. Async kinds return the existing job DTO (202); sync kinds return the file (200) as
    today.
  - `list(auth, q)`: the caller's own jobs across every async kind from `document_export_jobs`
    (`requested_by = caller`, same purge and expiry filter as the Master list), newest first with the same
    cursor paging; each done job's `download_path` is the unified route.
  - `download(auth, id)`: reads the job row, then hands the download to the owning service, so the per-kind
    owner rule and audit row stay byte-for-byte what they are today (Master, media and log exports: the
    requester only, anyone else 404; the documents zip: the requester or a System Admin, per the owner-checks
    spec).
- `apps/api/src/exports/export-door.controller.ts`: the routes.
  - `GET /exports/kinds`: the registry (any signed-in user; it names modules and formats, nothing more).
  - `POST /exports`: `@ExportAction()`, `{kind, format?, params?}` with the usual `Idempotency-Key`; 202 with
    the job for an async kind, 200 with the file for a sync kind.
  - `GET /exports`: the caller's jobs across kinds.
  - `GET /exports/{id}/download`: `@ExportAction()`, the unified download.

### Kind mapping
| kind | mode | handler (unchanged) |
| --- | --- | --- |
| `master` | async | `MasterExportService.start` (parts, view, regions, as_of) |
| `weekly_pack` | async | `MasterExportService.start` with `pack: true` |
| `site_pack` | async | `MasterExportService.start` with `site_pack` |
| `zip` | async | `ZipService.start` |
| `media` | async | `MediaExportService.start` |
| `audit_log` | async | `LogsService.startExport('audit_export')` |
| `security_log` | async | `LogsService.startExport('security_export')` |
| `dashboard` | sync | `DashboardService.export` |
| `daily_plan` | sync | `DailyPlanService.export` |
| `error_report` | sync | `MasterImportService.exportReport` (`params.run_id`) |
| `announcement_answers` | sync | `AnnouncementsService.exportCsv` (`params.announcement_id`) |

`params` is the kind's own body or query object, validated by the existing handler exactly as today.

## What was not changed
- Every existing endpoint keeps working byte-for-byte; no feature is lost and no caller has to move.
- Sync kinds stay sync through the door (200 with the file): turning them into jobs would change their
  behaviour, and the proposal changes the door, not the kinds.
- Scheduled exports (`/exports/schedules`) stay their own feature: they schedule the Master export, they are
  not an export kind.
- Downloads of stored files (document files, generated forms, templates, the uploaded file of an import run)
  are downloads under `docs/spec/export-owner-checks.md`, not export jobs; they are not kinds.
- Notify on done: today the mechanism is the e-mail of a scheduled Master export (`notifyOwner`) plus the job
  status on the Exports screen; an in-app notification writer is the sibling item U-03 (FR-8). The registry
  keeps one `notify` flag per kind so the writer plugs in in one place when U-03 lands. No notification
  behaviour changes in this PR.

## Tests
- `apps/api/test/export-door.test.ts`: the registry is served, an unknown kind is 422, each async kind starts
  through the door and lands in `document_export_jobs`, a sync kind returns its file, the unified list shows
  the caller's jobs of every kind and only the caller's, the unified download routes to the owner rules of each
  kind (requester, anyone else 404; zip admin), and the lock key `disable_export` refuses start and download.
- `apps/api/test/export-lock-coverage.test.ts` gained the new routes.

## Rollout
Purely additive: the door is new, nothing existing moves. Web screens keep their current endpoints; adopting
the door per screen is a later, per-screen change. Contract label `0.15.4231` (no migration).
