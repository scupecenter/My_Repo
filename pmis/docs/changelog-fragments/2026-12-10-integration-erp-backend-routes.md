## 2026-12-10: ERP linkage - PR-B backend routes part 1 (9780)

### Addition
- Screen routes (9917-9922 and 9924-9927): automated-identity list (metadata only), reconciliation table with cursor pagination, graph of department/register/link connections, read/write field ownership (this_system/erp/shared with owner_warn_on_edit), ignoring dead messages, pausing a link and muting it until a set time, and editable link policies with If-Match.
- A new masked_fields field on the outbound subscription: masking limits per future subscription (0.15.9927).
- The erp_wins conflict policy joins a single set: queue/erp_wins/system_wins/newest_wins, on both the link and the resolution payload (0.15.9928).

### Security
- The new integration_field_ownership table with literally forced row-level security and no policy (access through the doors only), and it is in the reset plan as a kept setting (KEEP).
- Every new write door requires a justification and records an audit line; muting refuses a past date, and ignoring refuses any message that is not dead.
