## ERP-FM-38 (partial): confirmed outbound delivery age on the integration health read (migration 9788)

### Added
- `integration_link_health_json` now returns `outbound_lag_seconds`: the number of seconds since the link's last confirmed outbound delivery (the latest `sent_at` from integration_deliveries), empty when there is no previous delivery. This is not a comprehensive sync lag: the inbound direction is not currently included, and ERP-FM-38 remains partial. The value also appears in the aggregate `integration_health_json` read with no other change. Only authorized live reads carry the key (empty = no previous delivery); the signed integration_health job result omits it, so the stored integration_links.health snapshot and the two Links screens keep their current shape.
- No change to the read gate, the audit log for each read, or any existing field.

### Rollout
- Applies to the integration health reads. The OpenAPI contract includes the optional `outbound_lag_seconds` field for both health operations. Unknown well-formed link IDs still return HTTP 200 with an empty body and no Content-Type. No grant, permission, settings, or CI workflow change.
