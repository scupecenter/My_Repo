# Installer: config templates in infra/templates (P6)

Spec note for PR #3247, the rebuild of #827 on current main. It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- The configuration files the installer used to write from heredocs inside its scripts now live as templates in `pmis/infra/templates/` (11 files): the nginx site, the ACME HTTP site and the map-tiles location; the systemd units for the API, MinIO, the file backup (service and timer) and the database jobs (service and timer); and the pgBackRest global and stanza configuration.
- `pmis/tools/install/lib-render.sh` renders a template: every `@@NAME@@` placeholder is replaced by the `NAME=value` argument given for it, with no shell expansion, so nginx variables (`$host`, `$request_uri`) and systemd variables (`$MINIO_OPTS`, `$MINIO_VOLUMES`) stay as written. A placeholder with no value stops the render with a message naming it, and the destination file is left as it was; the result is written only when every placeholder has a value.
- `install-ubuntu.sh` renders the MinIO and API units and the nginx sites from the templates; `install-db-backup.sh` renders the pgBackRest configuration and the database-job units; `install-file-backup.sh` renders the file-backup service and timer. The rendered output matches what the heredocs wrote, with one fix: the `/tiles/` location block was computed but never included in the nginx site; it is now included when `TILES_DIR` is set, and omitted when it is not.
- `pmis/docs/ops/rate-limits.md` names the nginx limit zones as the template writes them (`sham_api`, `sham_conn`, `sham_auth`).
- CI: the installer job syntax-checks and shellchecks `lib-render.sh` and `test-templates.sh` with the other installer scripts, and runs `tools/install/test-templates.sh` as its own step.
- Title: Installer: config templates in infra/templates (P6, rebuild of #827)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change
- Grants, RLS, policies and permissions: no change

## Files
Installer and templates:
- `pmis/infra/templates/nginx-acme.conf.tpl`, `nginx-site.conf.tpl`, `nginx-tiles.location.tpl`
- `pmis/infra/templates/pgbackrest-global.conf.tpl`, `pgbackrest-stanza.conf.tpl`
- `pmis/infra/templates/sham-api.service.tpl`, `sham-minio.service.tpl`
- `pmis/infra/templates/sham-db-job.service.tpl`, `sham-db-job.timer.tpl`
- `pmis/infra/templates/sham-files-backup.service.tpl`, `sham-files-backup.timer.tpl`
- `pmis/tools/install/lib-render.sh` (new), `test-templates.sh` (new)
- `pmis/tools/install/install-ubuntu.sh`, `install-db-backup.sh`, `install-file-backup.sh` (render from the templates)
- `pmis/tools/install/test-nginx-headers.sh` (reads the nginx site template)
- `.github/workflows/ci.yml` (installer job runs the template test)

API: none. Web: none.

## Tests
- `pmis/tools/install/test-templates.sh` renders every template with sample values and checks the result: no `@@` marker left, the sample values in place, nginx and systemd variables unchanged, the tiles location present with `TILES_DIR` and absent without it, and a missing value stopping the render while leaving the destination file untouched. It needs only bash and python3, and the installer CI job runs it on every PR.
- `pmis/tools/install/test-nginx-headers.sh` checks the security headers in the nginx site template; the installer CI job already runs it.
- Not run: the installer on a clean machine. CI on the PR head is the gate for the scripts and templates.

## Docs
- `docs/changelog-fragments/2026-11-29-install-templates-p6.md`
- `docs/ops/rate-limits.md` (zone names)
- This spec note.
