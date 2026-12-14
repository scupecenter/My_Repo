# PLC external data while creating drafts — governed read-only (PLC-117..125)

Carrier #3807 (AI write governance). The pure rules in
`apps/api/src/ai/plc-external-read.rules.ts` are now wired to stored settings
and doors; no new PR, table, permission key or migration number.

- Stored settings `plc_external` inside the AI write config (migration 12103
  extended in place, mirror byte-identical): **off by default**, no connector,
  no sensitive-class allowance. Admin save only (reason, If-Match, step-up,
  audit); enabling it or releasing the global kill switch is relaxing and
  needs the second-admin confirm. Connector secrets never live in the block
  (strict schema rejects them); they belong in the secret vault.
- Per connector and per source enablement (PLC-117/118): name, owner,
  environment, tenant, read scope, destination allowlist, classification,
  retention (1..720h); unique connector keys.
- `GET /ai/write/plc-external/settings` (admin) and compute-only
  `POST /ai/write/plc-external/assess`: connector, allowlist, allowances and
  kill switches come from the stored settings only — the body cannot supply
  or widen them. Nothing is fetched, sent, written or stored.
- Egress minimisation, masking, DLP/secret scan and destination allowlist
  (PLC-119); confidential/personal/financial/sensitive-location never egress
  without an explicit stored per-class allowance (PLC-120).
- Caller-supplied facts are labelled `caller_supplied_preview`, checked for
  source/ref, freshness, validity and confidences (PLC-121); conflict shows
  both values, absence is `unavailable` with manual fallback and no estimate
  (PLC-122). Cache key/freshness preview is isolated by
  tenant/project/permission/source/version (PLC-123).
- Storage policy is fixed: TLS, encryption at rest, metadata-only audit, no
  training, tenant-isolated embeddings, retention cap 720h (PLC-124).
- Kill switches at global/tenant/project/connector/model/capability level,
  rate/timeout/cost limits in settings (PLC-125).
- Settings > AI > Write surface in Arabic and English (switch, kill switch,
  stored connectors, assess preview), mocks, OpenAPI.

Not claimed complete: no live connector fetch, no connector editor UI beyond
the stored-settings surface, no mobile surface, checking/exact-head
audit/merging still owed. PLC acceptance stays 0/72, PLC 0/140 complete.
