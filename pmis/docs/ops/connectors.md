# Connectors and activation

Connectors and other activation features are completed in the product and
switched on from Settings. They are off by default. An administrator does not
edit server files, set environment variables, or add code to activate one.

## Activate

1. Open the connector in **Settings > Integrations & Connectors** (or the
   feature's own Settings screen where the product places it there).
2. Enter the connection data, linked project or channel, field mapping,
   conflict policy, schedule or webhook options, and any consumption ceiling
   the screen offers.
3. Enter a key or secret only in the write-only secret field. The secret is
   sealed, is never displayed again, and never appears in a payload, delivery
   log, export, or audit value.
4. Save the draft, then run **Test Connection**. Activation stays locked until
   the test succeeds for the exact saved settings. Editing the connection
   afterwards invalidates that test, so test again before reactivating.
5. Activate. Delivery, retry, dead-letter, and health records are visible on
   the connector screen with the response code and attempt count.

## Deactivate and delete

- **Deactivate** stops new sending, receiving, schedules, and webhooks while
  keeping the saved settings and read-only history.
- **Delete** asks for explicit confirmation, then removes the settings,
  sealed secret, subscriptions, and links. Historical delivery and audit
  records remain read-only where the product must retain them.
- A connector that is still in active use must be deactivated and unlinked
  before deletion.

## Operating rules

- Only system or integrations administrators may view or change connector
  settings, under the same role, project, and row-level permissions as the
  records the connector touches.
- Inbound records are applied through the existing registers and engines;
  a connector never creates a parallel register, queue, or ledger.
- A provider failure is recorded and retried with backoff, then dead-lettered
  for manual retry. It never fails silently and never blocks the local record
  that caused it.
- External prerequisites remain the customer's responsibility: the external
  account, app registration, consent, network reachability, and any provider
  quota must exist before the connection test can pass.
