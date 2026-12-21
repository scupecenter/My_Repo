## 2026-12-05: Switch requiring the in-app camera for snag photos (MB-04)

### Added
- A "Snag photo camera rule" card in Settings > Documents > Media: the switch requiring the in-app camera (default disabled).
- The same route `GET/PUT /settings/documents-qc` accepts the field `require_in_app_camera` with the same permissions, reason, version (If-Match) and audit-log recording.

### Decisions
- When the switch is enabled, uploading a fix photo (`POST /snags/{id}/photos`) rejects any photo that does not carry the in-app camera marker (422, reason `in_app_camera_required`). The switch is disabled by default, so behaviour stays as it is.
- The geofence radius and its card (proof photos) come from the main branch (migration 7220), so the duplication was removed from here. The migration number is 8034 because it patches the function text of 7220 and must run after it.
- No change to roles, permission keys or grants.
