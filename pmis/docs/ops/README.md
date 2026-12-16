# Operations index

For the person who runs the server. Nobody deploys without the owner's permission.

## Runbooks

| Task | Document |
|---|---|
| Update a server, recover from a failed migration | [`deploy-and-migrations.md`](deploy-and-migrations.md) |
| Check the merge queue in batches | [`merge-batching.md`](merge-batching.md) |
| Protect files, backups, restore drill, key rotation | [`../../infra/RUNBOOK.md`](../../infra/RUNBOOK.md), [`../../infra/restore-drill.md`](../../infra/restore-drill.md), [`key-rotation.md`](key-rotation.md) |
| Install a new server | [`../../tools/install/README.md`](../../tools/install/README.md) |
| HTTPS headers on the proxy | [`https-headers.md`](https-headers.md) |
| Reset project data (the contract and the steps) | [`data-reset.md`](data-reset.md) |
| Move the Site Master to production | [`site-master-migration.md`](site-master-migration.md) |
| Repository settings (branch rules, checks) | [`repo-settings.md`](repo-settings.md) |
| Keep the repository copy on the cloud drive current | [`repo-backup-copy.md`](repo-backup-copy.md) |
| CI and the security checks | [`../../infra/README.md`](../../infra/README.md) |
| Licenses of shipped packages | [`licenses.md`](licenses.md) |
| Load test (100 users, 1000 sites) | [`load-test.md`](load-test.md) |

## Feature notes (what an operator needs to know)

[`custom-registers.md`](custom-registers.md), [`integration-delivery.md`](integration-delivery.md), [`daily-delay.md`](daily-delay.md), [`data-quality.md`](data-quality.md), [`map-tiles.md`](map-tiles.md), [`notification-policy.md`](notification-policy.md), [`photo-fields.md`](photo-fields.md), [`register-rules.md`](register-rules.md), [`signed-stamped-copies.md`](signed-stamped-copies.md), [`site-pack.md`](site-pack.md), [`structure-by-template.md`](structure-by-template.md), [`thumbnail-limit.md`](thumbnail-limit.md), [`tools-equipment.md`](tools-equipment.md), [`walkthrough.md`](walkthrough.md).
[`custom-registers.md`](custom-registers.md), [`daily-delay.md`](daily-delay.md), [`data-quality.md`](data-quality.md), [`map-tiles.md`](map-tiles.md), [`notification-policy.md`](notification-policy.md), [`photo-fields.md`](photo-fields.md), [`register-rules.md`](register-rules.md), [`signed-stamped-copies.md`](signed-stamped-copies.md), [`site-pack.md`](site-pack.md), [`structure-by-template.md`](structure-by-template.md), [`thumbnail-limit.md`](thumbnail-limit.md), [`tools-equipment.md`](tools-equipment.md), [`walkthrough.md`](walkthrough.md).
- [register-links-enforce-runbook.md](register-links-enforce-runbook.md): the orphan check and switching on the declared register links

## Non-functional requirements

| Item | Value |
|---|---|
| Max data loss (RPO) | 15 minutes (WAL archiving every 15 min plus a nightly full backup) |
| Max downtime (RTO) | 4 hours in working hours, with a standby server and a restore drill every quarter |
| Backup retention | 14 daily, 8 weekly, 12 monthly, with one copy in another building |
| Project data and documents | Life of the project plus 10 years, read-only archive after closure |
| Audit log | 10 years, never deleted, append-only enforced in the database |
| System/error log | 12 months, then purged automatically |
| Performance | Pages under 2 s with 1000 sites and 100 concurrent users |
| Security | TLS on the internal network; encrypted backups |
More feature notes: [`assignment-templates.md`](assignment-templates.md), [`blocking-photo-minimum.md`](blocking-photo-minimum.md), [`calendar-feed.md`](calendar-feed.md), [`contract-boq.md`](contract-boq.md), [`dependent-register-links.md`](dependent-register-links.md), [`dialog-frame.md`](dialog-frame.md), [`duplicate-role.md`](duplicate-role.md), [`empty-states.md`](empty-states.md), [`expiry-radar.md`](expiry-radar.md), [`host-hardening.md`](host-hardening.md), [`hub-definition.md`](hub-definition.md), [`media-geotag.md`](media-geotag.md), [`new-device-mail-failure.md`](new-device-mail-failure.md), [`rate-limits.md`](rate-limits.md), [`region-generic-names.md`](region-generic-names.md), [`regions-in-lists.md`](regions-in-lists.md), [`register-visibility-guard.md`](register-visibility-guard.md), [`scheduled-exports.md`](scheduled-exports.md), [`settings-mode.md`](settings-mode.md), [`site-qr.md`](site-qr.md), [`stock-low-alert.md`](stock-low-alert.md), [`supply-chain.md`](supply-chain.md), [`table-kit-shared.md`](table-kit-shared.md), [`trigger-load.md`](trigger-load.md), [`warehouse-scan.md`](warehouse-scan.md), [`warranty-dlp.md`](warranty-dlp.md), and the trigger budget file [`trigger-budget.json`](trigger-budget.json).
