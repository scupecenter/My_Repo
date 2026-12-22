## 2026-12-12: ERP linkage - hash-mode outbound masking (PMO-08, D-12)

### Added
- A new masking mode per link `mask_mode`: `drop` (removing the masked value, the default — the same behaviour as the previous masking) or `hash` (replacing the masked value with its hexadecimal SHA-256 fingerprint, so the receiver identifies records without seeing the value; an absent field stays absent). It is set from the link save or from the link policies, and appears in the links response.
- The function `integration_mask_hash(jsonb)` (pgcrypto, `digest`): the fingerprint of the plain text for a string, or of the JSON text for anything else.

### Fixed
- The `integration-erp.test.ts` test looked for a machine identity on a stopped link in test mode, while the lookup only answers for a live enabled link — the test enabled the link before checking the identity and restored it after revocation.
- Per-destination masking fields (`integration_subscriptions.masked_fields`) are now applied in payload building alongside the link's masking list and with its same masking mode; a destination with no masking fields takes the link masking only.
