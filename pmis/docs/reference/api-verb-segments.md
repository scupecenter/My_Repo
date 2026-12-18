# API verb segments — inventory and classification

Measured 2026-12-18 (SKILLS-FIX-20261218-06). Scan: `@Controller` prefixes x literal `@Get/@Post/@Put/@Patch/@Delete` paths in `pmis/apps/api/src/**/*.controller.ts` — 1886 routes; inherited and template-literal routes are outside this scan. 66 distinct action segments, 264 route occurrences.

Verdict: every segment below is a legitimate action endpoint — a workflow transition, a job, a file transfer or an auth step with no CRUD resource to rename it to. Renaming any of them would break existing clients for no functional gain, so none is renamed. Growth is frozen instead: `pmis/tools/checks/check-verb-segments.mjs` (CI, rls-coverage job) fails when a count rises or a new verb appears, until this inventory classifies it and the baseline is raised in the same change. New endpoints should prefer a resource noun; an action segment needs a row here first.

## Workflow transitions (no CRUD equivalent; the state machine is the resource)

| Segment | Routes | Example |
|---|---|---|
| `submit` | 8 | `POST /import-batches/:id/submit` |
| `approve` | 7 | `POST /contract-lifecycle/:id/amendments/:amendmentId/approve` |
| `reject` | 6 | `POST /connect/advanced/actions/:id/reject` |
| `decide` | 13 | `POST /admin/attendance/entries/:id/decide` |
| `apply` | 7 | `POST /contract-lifecycle/:id/amendments/:amendmentId/apply` |
| `revoke` | 14 | `POST /dashboard/share-links/:id/revoke` |
| `cancel` | 3 | `POST /meetings/:id/cancel` |
| `claim` | 5 | `DELETE /daily-plans/:date/regions/:regionId/claim` |
| `confirm` | 5 | `POST /auth/local/2fa/enrol/confirm` |
| `accept` | 1 | `POST /messages/external/accept` |
| `complete` | 1 | `POST /contract-lifecycle/:id/renewal/complete` |
| `close` | 1 | `POST /incident-investigations/close` |
| `open` | 2 | `GET /field-trips/open` |
| `withdraw` | 4 | `POST /messages/task-proposals/:id/withdraw` |
| `void` | 3 | `POST /library/generated/:id/void` |
| `escalate` | 1 | `POST /field-trips/escalate` |
| `acknowledge` | 1 | `POST /reports/data-quality/anomalies/:id/acknowledge` |
| `respond` | 2 | `POST /announcements/:id/respond` |
| `request` | 2 | `POST /auth/local/password-reset/request` |
| `forward` | 1 | `POST /messages/actions/:id/forward` |
| `leave` | 1 | `POST /messages/threads/:id/leave` |

## Jobs and operations (start/inspect a unit of work)

| Segment | Routes | Example |
|---|---|---|
| `run` | 26 | `POST /ai/design48/ask29/run` |
| `sync` | 6 | `GET /settings/integrations/external/:kind/sync/links` |
| `test` | 3 | `POST /admin/mail/test` |
| `evaluate` | 3 | `POST /approval-quorum/evaluate` |
| `generate` | 3 | `POST /library/forms/:id/generate` |
| `scan` | 1 | `POST /media/geo/scan` |
| `schedule` | 1 | `PUT /reports/custom/:id/schedule` |
| `dispatch` | 1 | `POST /notifications/pmi-communications/dispatch` |
| `retry` | 1 | `POST /admin/mail/outbox/:id/retry` |
| `refresh` | 1 | `POST /reports/source-index/:sourceKey/refresh` |
| `purge` | 2 | `POST /admin/voice-notes/purge` |
| `reset` | 2 | `POST /settings/client-setup/commercial-checklist/reset` |
| `restore` | 5 | `POST /recycle-bin/:id/restore` |
| `archive` | 12 | `GET /audit-log/archive` |
| `start` | 5 | `POST /auth/local/2fa/enrol/start` |
| `stop` | 2 | `POST /presence/editing/stop` |

## File transfer

| Segment | Routes | Example |
|---|---|---|
| `export` | 31 | `GET /ai/design48/ask29/settings/export` |
| `import` | 11 | `GET /engines/import/profiles` |
| `download` | 13 | `GET /audit-log/archive/exports/:id/download` |
| `upload` | 1 | `POST /structure-proposals/upload` |

## Auth, session and switches

| Segment | Routes | Example |
|---|---|---|
| `login` | 1 | `POST /auth/local/login` |
| `logout` | 1 | `POST /auth/logout` |
| `verify` | 4 | `POST /me/email-change/verify` |
| `activate` | 1 | `POST /pmo/plc-creation/initiation/packages/:id/activate` |
| `deactivate` | 4 | `POST /saved-views/:id/deactivate` |
| `enable` | 1 | `POST /custom-registers/:key/enable` |
| `disable` | 1 | `POST /me/two-factor/disable` |
| `lock` | 5 | `DELETE /registers/:key/columns/:field/lock` |
| `unlock` | 1 | `POST /daily-plans/:date/regions/:regionId/unlock` |

## Assignment, sharing and misc actions

| Segment | Routes | Example |
|---|---|---|
| `assign` | 1 | `POST /labels/:id/assign` |
| `unassign` | 1 | `POST /labels/:id/unassign` |
| `transfer` | 3 | `POST /exports/schedules/:id/transfer` |
| `share` | 1 | `POST /connect/ask/threads/:id/share` |
| `subscribe` | 1 | `POST /me/push/subscribe` |
| `unsubscribe` | 1 | `POST /me/push/unsubscribe` |
| `pin` | 3 | `POST /messages/actions/:id/pin` |
| `unpin` | 1 | `POST /saved-views/:id/unpin` |
| `hide` | 2 | `POST /messages/:id/link-previews/hide` |
| `copy` | 1 | `POST /assignments/copy` |
| `move` | 1 | `POST /files/:file_id/move` |
| `merge` | 3 | `GET /settings/imports/merge` |
| `remove` | 3 | `POST /engines/search/index/remove` |
| `propose` | 1 | `POST /engines/scoring/schema/propose` |
| `validate` | 2 | `POST /engines/contracts/validate` |
| `send` | 2 | `POST /integrations/esign/envelopes/:id/send` |
