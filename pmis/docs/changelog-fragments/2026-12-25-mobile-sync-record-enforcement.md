# Mobile sync record enforcement (items 105, 108, 113)

- The record-enforcement rules are now called by the production service,
  not only unit-tested: `POST /connect-mobile/sync/actions` resolves the
  principal from the caller's active role assignments on the server and
  admits every queued action through `admitOfflineEntry` /
  `authorizeMobileRecord` before the database ledger sees it. A client
  claiming a higher role in the body, query or headers changes nothing.
- A principal the server resolves to no mobile interface (no recognised
  role, or a pending assignment) is refused the whole queue with 403;
  nothing is applied and no ledger row is written. A revoked principal
  keeps the item 108 lock. Replay protection stays with the ledger's
  unique (user, client_action_id) row.
- Company isolation binds company records: a contractor reaches only
  their own company's assigned records. The sync kinds touch only the
  actor's own notification/device rows (scoped to the actor by the
  database door) or apply nothing, so their server-derived record scope
  is personal; the scope is never taken from a client claim.
- Negative proof in `connect-mobile-server.test.ts`: the queue is
  refused 403 with an executive-role claim header while the caller
  holds no mobile role (notification unread, ledger empty), then the
  same queue is admitted once the server-side field role is granted.
