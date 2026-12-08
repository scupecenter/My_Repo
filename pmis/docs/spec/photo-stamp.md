# Photo stamp and in-app photo camera (N-132)

Status: draft for review. Migration 2570, contract 0.15.2570.

## What it does
- Setting `media.photo_stamp` (Settings > Documents > Media): `enabled` (OFF by default), `corner`, up to 4 `lines`, `radius_m`, `outside_radius` (`warn` or `block`). Changes need a reason, step-up and If-Match, and are audited (`media_stamp_update`).
- At upload of a document slot photo or a QC snag photo, the chosen lines are burned into a COPY. The original is stored as uploaded and stays the evidence. The text is transparent: white with a dark outline, no background box.
- The copy is stored under its own random key; its hash, size, time and lines are kept on the photo's `media_geo` row. `GET /files/{id}/download?variant=stamped` returns it (same region and audit checks as the original). The file list shows a "Stamped copy" link and an "outside the site radius" chip.
- The in-app camera (`PhotoCamera`) is a getUserMedia viewfinder (like `RecordVideo`). It reads the phone position with its accuracy and sends `in_app_camera`, `capture_source=camera`, `device_lat`, `device_lon`, `device_accuracy_m`, `captured_at` with the photo. A photo from the gallery sends none of them.
- `photo_rules.camera_only` is enforced at slot upload (shared with Q-02, PR #1928): the photo needs `capture_source=camera` or `in_app_camera`.
- The distance rule reuses `media.geotag` machinery (`media_geo`); `radius_m` is the stamp's own limit. Block mode refuses with 422 `file_rejected`, `reason` `outside_radius`, or `location_required` when the phone sent no point. Warn mode accepts and flags.

## Plan
1. Migration 2570 (setting, functions, nine `media_geo` columns). 2. API: `photo-stamp.ts` (pure), service, controller, wiring in `documents.service` and `snags.service`. 3. Contract and generated types. 4. Web: settings card, `PhotoCamera`, DocSlots and SiteSnags, offline sync sends `capture_source`. 5. Tests and docs.

## Limits
- The Arabic site name is its own line option (`site_name_ar`, printed only when the site has one). It is drawn with a bundled Noto Sans Arabic (OFL, `apps/api/assets/fonts`) so the letters are joined and right-to-left on every server; if the folder is not deployed the stamp falls back to the server's fonts. The Dockerfile or build must ship `apps/api/assets`.
- Stamped copies are not listed by storage maintenance; they go with the file's data reset.
- Photos already stored are never stamped.
