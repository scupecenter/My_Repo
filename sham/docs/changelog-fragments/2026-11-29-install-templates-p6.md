## 2026-11-29 (Install-6): Installer configuration templates in infra/templates
- **Changed:** the configuration files the installer used to write from inside the scripts (the nginx site, the systemd units for the API, MinIO, file backup and database backup, and the pgBackRest configuration) were moved to templates in `sham/infra/templates`, and the installer renders them through `tools/install/lib-render.sh`. The output matches the previous one, and rendering fails if a value is missing and does not touch the target file.
- **Changed:** fix: the `/tiles/` maps block was computed but not included in the nginx site; it is now included when `TILES_DIR` is set.
- **Added:** `tools/install/test-templates.sh` in the installer job in CI, and the nginx headers test reads the template.
