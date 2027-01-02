# API verb segments — inventory and classification

Re-measured 2026-12-31 on carrier #4542 unioned with main c309e88e: the grown segments (`accept` 3 -> 4, `apply` 9 -> 10, `approve` 8 -> 9, `compare` 4 -> 5, `preview` 12 -> 13, `promote` new at 1 on `POST /launch-scenarios/:code/promote`, `run` 27 -> 28, `undo` 2 -> 3) keep the classification of their existing rows below — the same workflow-transition, job and file-transfer actions on the carrier resources, no CRUD resource to rename them to.
Re-measured 2026-12-28 on carrier #4542 unioned with main 2cbcc43baa7a: the grown segments `accept` 2 -> 3, `apply` 9 -> 10, `approve` 8 -> 9, `compare` 4 -> 5, `generate` 4 -> 5, `preview` 11 -> 12, `run` 27 -> 28, `undo` 2 -> 3 keep the classification of their existing rows below — the same workflow-transition and job/operation actions on this carrier's resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes.

Re-measured 2026-12-30 on carrier #4557 (all-methodologies ceremonies/linkage): the grown segments (`accept` 2 -> 3 on `POST /projects/:id/methodology/custody/:custodyId/accept`, `confirm` 5 -> 6 on `POST /projects/:id/methodology/outputs/:outputId/confirm`, `convert` 1 -> 2 on `POST /projects/:id/methodology/outputs/:outputId/convert`) keep the classification of their existing rows below — workflow-transition actions on the ceremony-output and custody resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes.
Re-measured 2026-12-30 on carrier #4538 unioned with main 01797658a3: the grown segment `transition` 29 -> 30 (carrier asset-register transition plus main privacy-request transition) keeps the classification of its existing rows below, and the gate baseline was raised to the measured count in the same change, as the gate prescribes.
Re-measured 2026-12-28 on carrier #4538 unioned with main 2cbcc43baa7a: the grown segments `complete` 1 -> 2, `decide` 14 -> 15, `export` 31 -> 32, `import` 12 -> 13, `transition` 28 -> 29 keep the classification of their existing rows below — the same workflow-transition and job/operation actions on this carrier's resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes.

Re-measured 2026-12-29 on carrier #4545 unioned with main a50341c8334f (#3345 merged): the grown segment `test` 8 -> 11 (`POST /settings/siem-export/test` on #4545 plus `POST /settings/marketplace/packages/test` and `POST /settings/marketplace/remote/test` on #3345) and `transition` 28 -> 29 (`POST /settings/privacy/requests/{id}/transition` on #4545) keep the classification of their existing rows below, and the gate baseline was raised to the measured counts in the same change, as the gate prescribes.
Re-measured 2026-12-28 on carrier #4545 unioned with main 2cbcc43baa7a: the grown segments `test` 8 -> 9, `transition` 28 -> 29 keep the classification of their existing rows below — the same workflow-transition and job/operation actions on this carrier's resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes.
Re-measured 2026-12-29 on carrier #3345 (FT-32 app marketplace) unioned with main eec552edaf34: the grown segment (`test` 8 -> 10 on `POST /settings/marketplace/packages/test` and `POST /settings/marketplace/remote/test`) keeps the classification of its existing row below — the same job/operation verification actions on the marketplace resources — and the gate baseline was raised to the measured count in the same change, as the gate prescribes.

Re-measured 2026-12-28 on carrier #4528 (items 334+335, orphan settings wired) unioned with main 6da8fde545bb: the grown segments (`evaluate` 3 -> 4 on `POST /engines/platform/test-matrix/evaluate`, `search` 11 -> 13 on `GET /engines/search/coverage` and `POST /engines/search/expand`) keep the classification of their existing rows below — the same job/operation evaluation and search actions on the engines resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes.
Re-measured 2026-12-25 on carrier #4413 (contractors/vendors portal workspace 12730) unioned with #4412 head 0b9439b624aa: the grown segments (`decide` 13 -> 14 on `POST /portal/admin/date-proposals/:id/decide`, `download` 18 -> 19 on `GET /portal/documents/download/:token`) keep the classification of their existing rows below — the same workflow-transition decision and file-transfer actions on the portal resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes.
Re-measured 2026-12-25 on carrier #4417 (on-prem pull updater + support centre, items 118-129): the grown segments (`approve` 7 -> 8, `POST /settings/updater/approve`; `import` 11 -> 12, `POST /settings/updater/import`; `preview` 10 -> 11, `POST /support-centre/diagnostics/preview`; `send` 2 -> 3, `POST /support-centre/tickets/:id/send`; `transition` 27 -> 28, `POST /support-centre/tickets/:id/transition`) keep the classification of their existing rows below — the same workflow-transition, file-transfer and job/operation actions on the updater and support-ticket resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes.

Re-measured 2026-12-25 on the #4303 Jira single carrier unioned with main: the new Jira doors use noun segments (`imports`, `sync-runs`, `test-connection`, `webhook-registrations`), so no verb count grows and the gate baseline is unchanged. Re-measured 2026-12-22 on the #4053 union tree after the SharePoint/OneDrive routes entered it: the grown segments (`copy`, `download`, `start`, `test`, `upload`) keep the classification of their existing rows below, the new segment `invite` is classified with assignment/sharing actions (inviting a recipient to a shared file item), and the gate baseline was raised to the measured counts in the same change, as the gate prescribes. Measured 2026-12-18 (SKILLS-FIX-20261218-06), re-measured 2026-12-21 on the #4052 union tree after the Zoom/Slack routes entered it: the grown segments (`cancel`, `notify`, `start`, `test`) keep the classification of their existing rows below — the same workflow-transition and job/operation actions on the Zoom meeting and Slack notify resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes. Previously re-measured 2026-12-20 on the #4060 union tree after main's integration-framework, data-reset, PMO-pack and Microsoft Teams routes entered it: the grown segments (`archive`, `cancel`, `compare`, `delete`, `disable`, `dispatch`, `download`, `grant`, `preview`, `refresh`, `resend`, `start`, `sync`, `test`) keep the classification of their existing rows below — the same workflow-transition, job/operation, file-transfer and auth/switch actions on the new resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes. Scan: `@Controller` prefixes x literal `@Get/@Post/@Put/@Patch/@Delete` paths in `pmis/apps/api/src/**/*.controller.ts` — 1967 routes; inherited and template-literal routes are outside this scan. 121 distinct action segments, 468 route occurrences (66 segments / 264 occurrences in the first inventory, plus 55 segments / 185 occurrences found by the completion audit the same day, plus 19 occurrences on the union routes). Re-measured 2026-12-22 on the Slack unification carrier #1812 unioned with main (#4052 Zoom/Slack merged): the new Slack doors use noun segments (`removal`, `deliveries`, `revocation`, `oauth/authorization`, `test-message`, `verification`, `rotation`), so no verb count grows and the gate baseline is unchanged.
Re-measured 2026-12-23 on carrier #4320 (connector activation): the grown segments (`start`, `sync`) keep the classification of their existing rows below — the same job/operation actions on the connector activation resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes. Measured 2026-12-18 (SKILLS-FIX-20261218-06), re-measured 2026-12-21 on the #4052 union tree after the Zoom/Slack routes entered it: the grown segments (`cancel`, `notify`, `start`, `test`) keep the classification of their existing rows below — the same workflow-transition and job/operation actions on the Zoom meeting and Slack notify resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes. Previously re-measured 2026-12-20 on the #4060 union tree after main's integration-framework, data-reset, PMO-pack and Microsoft Teams routes entered it: the grown segments (`archive`, `cancel`, `compare`, `delete`, `disable`, `dispatch`, `download`, `grant`, `preview`, `refresh`, `resend`, `start`, `sync`, `test`) keep the classification of their existing rows below — the same workflow-transition, job/operation, file-transfer and auth/switch actions on the new resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes. Scan: `@Controller` prefixes x literal `@Get/@Post/@Put/@Patch/@Delete` paths in `pmis/apps/api/src/**/*.controller.ts` — 1967 routes; inherited and template-literal routes are outside this scan. 121 distinct action segments, 468 route occurrences (66 segments / 264 occurrences in the first inventory, plus 55 segments / 185 occurrences found by the completion audit the same day, plus 19 occurrences on the union routes).
Measured 2026-12-18 (SKILLS-FIX-20261218-06), re-measured 2026-12-21 on the #4052 union tree after the Zoom/Slack routes entered it: the grown segments (`cancel`, `notify`, `start`, `test`) keep the classification of their existing rows below — the same workflow-transition and job/operation actions on the Zoom meeting and Slack notify resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes. Previously re-measured 2026-12-20 on the #4060 union tree after main's integration-framework, data-reset, PMO-pack and Microsoft Teams routes entered it: the grown segments (`archive`, `cancel`, `compare`, `delete`, `disable`, `dispatch`, `download`, `grant`, `preview`, `refresh`, `resend`, `start`, `sync`, `test`) keep the classification of their existing rows below — the same workflow-transition, job/operation, file-transfer and auth/switch actions on the new resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes. Scan: `@Controller` prefixes x literal `@Get/@Post/@Put/@Patch/@Delete` paths in `pmis/apps/api/src/**/*.controller.ts` — 1967 routes; inherited and template-literal routes are outside this scan. 121 distinct action segments, 468 route occurrences (66 segments / 264 occurrences in the first inventory, plus 55 segments / 185 occurrences found by the completion audit the same day, plus 19 occurrences on the union routes).
Measured 2026-12-18 (SKILLS-FIX-20261218-06), re-measured 2026-12-20 on the #4060 union tree after main's integration-framework, data-reset, PMO-pack and Microsoft Teams routes entered it: the grown segments (`archive`, `cancel`, `compare`, `delete`, `disable`, `dispatch`, `download`, `grant`, `preview`, `refresh`, `resend`, `start`, `sync`, `test`) keep the classification of their existing rows below — the same workflow-transition, job/operation, file-transfer and auth/switch actions on the new resources — and the gate baseline was raised to the measured counts in the same change, as the gate prescribes. Re-measured 2026-12-21 on the #3675 union tree: `reset` grew 2 -> 3 with `POST /admin/mail/templates/:kind/reset` (the same job/operation classification as its row below), and the baseline was raised in the same change. Scan: `@Controller` prefixes x literal `@Get/@Post/@Put/@Patch/@Delete` paths in `pmis/apps/api/src/**/*.controller.ts` — 1967 routes; inherited and template-literal routes are outside this scan. 121 distinct action segments, 468 route occurrences (66 segments / 264 occurrences in the first inventory, plus 55 segments / 185 occurrences found by the completion audit the same day, plus 19 occurrences on the union routes).

Verdict: every segment below is a legitimate action endpoint — a workflow transition, a job, a file transfer or an auth step with no CRUD resource to rename it to. Renaming any of them would break existing clients for no functional gain, so none is renamed. Growth is frozen instead: `pmis/tools/checks/check-verb-segments.mjs` (CI, rls-coverage job) fails when a count rises or a segment from its CANDIDATE_VERBS list (common action verbs not yet in the API) appears, until this inventory classifies it and the baseline is raised in the same change. New endpoints should prefer a resource noun; an action segment needs a row here first. Ambiguous noun/verb segments (report, review, score, view, index, match, stage, register, release, health) and hyphenated compound actions (act-on-behalf, bulk-assign, assign-tags) are outside the frozen set: they read as resources or compound names, and freezing them is a separate classification decision.

## Workflow transitions (no CRUD equivalent; the state machine is the resource)

| Segment | Routes | Example |
|---|---|---|
| `submit` | 8 | `POST /import-batches/:id/submit` |
| `approve` | 8 | `POST /contract-lifecycle/:id/amendments/:amendmentId/approve` |
| `reject` | 6 | `POST /connect/advanced/actions/:id/reject` |
| `decide` | 14 | `POST /admin/attendance/entries/:id/decide` |
| `apply` | 9 | `POST /contract-lifecycle/:id/amendments/:amendmentId/apply` |
| `revoke` | 16 | `POST /dashboard/share-links/:id/revoke`, `POST /qr-labels/:id/revoke` (QR label revocation, item 178), `POST /external-gateway/invitations/:id/revoke` (external invitation revocation, #4412) |
| `cancel` | 6 | `POST /meetings/:id/cancel` |
| `claim` | 6 | `DELETE /daily-plans/:date/regions/:regionId/claim` |
| `confirm` | 6 | `POST /auth/local/2fa/enrol/confirm`, `POST /projects/:id/methodology/outputs/:outputId/confirm` (human confirmation of a ceremony output before conversion, #4557) |
| `accept` | 3 | `POST /messages/external/accept`, `POST /projects/:id/methodology/custody/:custodyId/accept` (custody receiver acceptance before handover to O&M, #4557) |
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
| `sync` | 9 | `GET /settings/integrations/external/:kind/sync/links` |
| `test` | 10 | `POST /admin/mail/test`, `POST /admin/web-push/test` (items 23-24), `POST /settings/integrations/external/{kind}/files/test` (SharePoint/OneDrive round-trip, #4302), `POST /settings/marketplace/packages/test` and `POST /settings/marketplace/remote/test` (FT-32 package-file and remote-catalogue verification, #3345) |
| `evaluate` | 4 | `POST /approval-quorum/evaluate`, `POST /engines/platform/test-matrix/evaluate` (stored test-matrix decision, items 334+335) |
| `generate` | 4 | `POST /library/forms/:id/generate`, `POST /admin/web-push/generate` (VAPID generation, item 23) |
| `scan` | 1 | `POST /media/geo/scan` |
| `schedule` | 1 | `PUT /reports/custom/:id/schedule` |
| `dispatch` | 3 | `POST /notifications/pmi-communications/dispatch`, `POST /settings/connect-mobile-build/dispatch` (mobile build job) |
| `promote` | 1 | `POST /launch-scenarios/:code/promote` (workflow-transition action on this carrier resource, classified 2026-12-28) |
| `reconcile` | 1 | `GET /assets/reconcile` (jobs/operations action on this carrier resource, classified 2026-12-28) |
| `retry` | 1 | `POST /admin/mail/outbox/:id/retry` |
| `refresh` | 2 | `POST /reports/source-index/:sourceKey/refresh` |
| `purge` | 2 | `POST /admin/voice-notes/purge` |
| `reset` | 3 | `POST /settings/client-setup/commercial-checklist/reset`, `POST /settings/durable-jobs/circuits/reset` (durable job circuit reset, #4282) |
| `reset` | 3 | `POST /settings/client-setup/commercial-checklist/reset`, `POST /admin/mail/templates/:kind/reset` |
| `restore` | 5 | `POST /recycle-bin/:id/restore` |
| `archive` | 15 | `GET /audit-log/archive` |
| `start` | 9 | `POST /auth/local/2fa/enrol/start` |
| `stop` | 2 | `POST /presence/editing/stop` |

## File transfer

| Segment | Routes | Example |
|---|---|---|
| `export` | 31 | `GET /ai/design48/ask29/settings/export` |
| `import` | 12 | `GET /engines/import/profiles` |
| `download` | 19 | `GET /audit-log/archive/exports/:id/download`, `GET /connect-mobile/app-releases/:platform/download` (mobile app file) |
| `upload` | 2 | `POST /structure-proposals/upload` |

## Auth, session and switches

| Segment | Routes | Example |
|---|---|---|
| `login` | 1 | `POST /auth/local/login` |
| `logout` | 1 | `POST /auth/logout` |
| `verify` | 5 | `POST /me/email-change/verify`, `POST /trust/vc/verify` |
| `activate` | 1 | `POST /pmo/plc-creation/initiation/packages/:id/activate` |
| `deactivate` | 4 | `POST /saved-views/:id/deactivate` |
| `enable` | 1 | `POST /custom-registers/:key/enable` |
| `disable` | 2 | `POST /me/two-factor/disable` |
| `lock` | 7 | `DELETE /registers/:key/columns/:field/lock`, `POST /trust/seal/lock` (trust seal lock, ARC-06 #4051) |
| `unlock` | 2 | `POST /daily-plans/:date/regions/:regionId/unlock`, `POST /trust/seal/unlock` (trust seal unlock, ARC-06 #4051) |
| `seal` | 4 | `POST /trust/seal/setup`, `POST /trust/seal/unlock`, `POST /trust/seal/lock`, `POST /trust/seal/rewrap` (trust seal lifecycle, ARC-06 #4051) |

## Assignment, sharing and misc actions

| Segment | Routes | Example |
|---|---|---|
| `assign` | 1 | `POST /labels/:id/assign` |
| `unassign` | 1 | `POST /labels/:id/unassign` |
| `transfer` | 3 | `POST /exports/schedules/:id/transfer` |
| `share` | 3 | `POST /connect/ask/threads/:id/share`, `GET /public/share/:token` and `POST /public/share/:token` (public share-link snapshot page and passcode submission, item 179) |
| `invite` | 1 | `POST /settings/integrations/external/:kind/files/items/:itemId/invite` |
| `subscribe` | 1 | `POST /me/push/subscribe` |
| `unsubscribe` | 1 | `POST /me/push/unsubscribe` |
| `pin` | 3 | `POST /messages/actions/:id/pin` |
| `unpin` | 1 | `POST /saved-views/:id/unpin` |
| `hide` | 3 | `POST /messages/:id/link-previews/hide` |
| `copy` | 2 | `POST /assignments/copy` |
| `move` | 1 | `POST /files/:file_id/move` |
| `merge` | 3 | `GET /settings/imports/merge` |
| `remove` | 3 | `POST /engines/search/index/remove` |
| `propose` | 1 | `POST /engines/scoring/schema/propose` |
| `validate` | 2 | `POST /engines/contracts/validate` |
| `send` | 3 | `POST /integrations/esign/envelopes/:id/send` |

## Completion audit additions (same scan, unambiguous single-word verbs)

| Segment | Routes | Example |
|---|---|---|
| `ack` | 3 | `POST /settings/client-errors/alerts/:id/ack` |
| `adjust` | 1 | `POST /admin/attendance/entries/:id/adjust` |
| `appeal` | 1 | `POST /connect/advanced/reports/:id/appeal` |
| `assemble` | 1 | `POST /reports/pmi/assemble` |
| `assess` | 5 | `POST /vendor-sla/assess` |
| `bypass` | 1 | `POST /settings/new-device-code/bypass` |
| `check` | 1 | `GET /settings/register-links/check` |
| `commit` | 1 | `POST /pmo/allocations/:id/commit` |
| `compare` | 4 | `POST /document-review/compare` |
| `deindex` | 1 | `GET /knowledge-base/governance/deindex` |
| `delete` | 8 | `POST /document-library/:doc_type_id/delete`, `POST /settings/connect-mobile-signing-key/delete` (sealed signing key removal with reason) |
| `discard` | 1 | `POST /workflow/versions/:version/discard` |
| `dismiss` | 1 | `POST /link-proposals/:id/dismiss` |
| `dissolve` | 1 | `POST /pmo/plc-creation/initiation/packages/:id/dissolve` |
| `end` | 2 | `POST /admin/sessions/:id/end` |
| `enrol` | 4 | `POST /auth/local/2fa/enrol/start` |
| `ensure` | 2 | `POST /connect/advanced/project-channels/ensure`, `POST /qr-labels/ensure` (idempotent QR label issue, item 178) |
| `extend` | 1 | `POST /registers/car_dispatcher/records/:id/extend` |
| `extract` | 1 | `POST /connect/advanced/meetings/:id/actions/extract` |
| `follow` | 5 | `PUT /sites/:id/follow` |
| `freeze` | 1 | `POST /reports/company-score/freeze` |
| `grant` | 2 | `POST /reports/source-index/certifications/:reportKey/grant` |
| `insert` | 1 | `POST /workflow/versions/:version/tasks/insert` |
| `instantiate` | 1 | `POST /reports/templates/:id/instantiate` |
| `invalidate` | 1 | `POST /reports/cache/invalidate` |
| `learn` | 1 | `POST /engines/import/column-mapping/learn` |
| `lift` | 1 | `POST /settings/structural-freeze/lift` |
| `notify` | 2 | `POST /settings/integrations/external/teams/notify` |
| `preview` | 11 | `POST /settings/weight-sets/:id/preview` |
| `prune` | 1 | `POST /reports/data-quality/snapshots/prune` |
| `publish` | 6 | `POST /settings/weight-sets/:id/publish` |
| `reactivate` | 3 | `POST /site-master/columns/:ord/reactivate` |
| `reapply` | 1 | `POST /reports/templates/:id/reapply` |
| `reassign` | 1 | `POST /tasks/reassign` |
| `redact` | 1 | `POST /connect/advanced/meetings/artifacts/:id/redact` |
| `redeliver` | 1 | `POST /pmo/plc-creation/gate-decisions/:id/redeliver` |
| `reinspect` | 1 | `POST /registers/quality/records/:id/reinspect` |
| `render` | 1 | `POST /engines/templates/render` |
| `resend` | 2 | `POST /me/email-change/resend` |
| `resolve` | 5 | `POST /connect/advanced/reports/:id/resolve`, `POST /qr-labels/resolve` (authenticated QR scan resolution, item 178) |
| `retire` | 1 | `POST /library/form-templates/:id/retire` |
| `revert` | 4 | `POST /document-overrides/:override_id/revert` |
| `rollback` | 25 | `POST /ai/design48/ask29/settings/rollback` |
| `search` | 13 | `POST /connect/advanced/ediscovery/search`, `GET /engines/search/coverage`, `POST /engines/search/expand` (stored unified-search completion, items 334+335) |
| `simulate` | 4 | `GET /matrix/simulate`, `POST /governance/simulate` (97032 dry-run) |
| `snooze` | 2 | `POST /me/notification-prefs/snooze` |
| `suggest` | 4 | `POST /tasks/:id/slots/suggest` |
| `sweep` | 1 | `POST /connect/advanced/messages/edit-history/sweep` |
| `tick` | 23 | `POST /ai/design48/ask29/tick` |
| `touch` | 1 | `POST /me/presence/touch` |
| `transition` | 28 | `POST /ai/design48/ask29/records/:id/transition` |
| `triage` | 3 | `GET /daily-plans/:date/regions/:regionId/triage` |
| `undo` | 2 | `POST /settings/client-setup/migration-import/runs/:id/undo` |
| `unmatch` | 1 | `POST /pmo-finance/ledger/matches/:matchId/unmatch` |
| `unregister` | 1 | `POST /connect-mobile/push/unregister` |

## Unified Document & Template Engine additions (12703, 2026-12-23)

The document-engine facade reuses the classified workflow-transition and
file-transfer segments of the doors it fronts, on its own resources:
`submit` 8 -> 9 (`POST /document-engine/imports/:id/submit`), `apply` 7 -> 8
(`POST /document-engine/master-imports/:id/apply`), `rollback` 25 -> 26
(`POST /document-engine/imports/:id/rollback`), `download` 14 -> 17 with the mobile app download on carrier #4066
(`GET /document-engine/templates/:templateId/download`,
`GET /document-engine/exports/:id/download`) and `run` 26 -> 27
(`POST /document-engine/schedules/:id/run`). The gate baseline was raised to
the measured counts in the same change, as the gate prescribes.

## Public share links additions (999686, 2026-12-25)

Public share links (Master item 179) reuse the classified sharing segment on
their own public resource: `share` 1 -> 3 (`GET /public/share/:token`, the
read-only scrubbed snapshot page, and `POST /public/share/:token`, its
passcode submission; public sharing is off by default and the token is stored
only as a hash). The gate baseline was raised to the measured count in the
same change, as the gate prescribes.

## QR labels additions (999685, 2026-12-25)

QR labels (Master item 178) reuse the classified workflow-transition and
operation segments on their own resource: `ensure` 1 -> 2
(`POST /qr-labels/ensure`, idempotent label issue), `resolve` 4 -> 5
(`POST /qr-labels/resolve`, authenticated scan resolution that grants no
access by token alone) and `revoke` 14 -> 15
(`POST /qr-labels/:id/revoke`). The new segment `rotate` 1
(`POST /qr-labels/:id/rotate`) is classified here as a workflow transition:
it atomically retires the active opaque token and issues its replacement,
with no CRUD resource to rename it to. The gate baseline was raised to the
measured counts in the same change, as the gate prescribes.

## Trust conditional additions (12524, #4051)

Trust conditional slices (items 4, 6, 7, 16, 17, 20, 21; carrier open
2026-12-17) reuse classified workflow-transition segments on their own
resource: `rotate` 1 -> 2 (`POST /trust/keys/rotate`, key rotation by
purpose) and `verify` 4 -> 5 (`POST /trust/vc/verify`, verifiable
credential verification). The new segment `wipe` 1
(`POST /trust/secrets/wipe`) is classified here as a workflow transition:
it wipes a sealed trust secret and deactivates its slice, with no CRUD
resource to rename it to. The gate baseline was raised to the measured
counts in the same change, as the gate prescribes.
