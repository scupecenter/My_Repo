# ERP central framework (#3336, migration 999503)

The ERP sync now registers in the central integration engine (connector `erp`,
link `erp-sync`), enqueues `automation_event_outbox` rows (the one outbox), resends dead letters
under their original idempotency key, applies inbound records to admin-mapped
local registers as drafts or central conflicts, speaks OAuth2
(client-credentials and refresh-token) and provider-native protocols
(SAP/Dynamics OData, Oracle REST, Odoo JSON-RPC, NetSuite SuiteTalk,
QuickBooks query, Xero), and publishes Mobile summary, Report Center
(`erp_sync_overview`) and relations doors. All off by default, activation
from Settings only, secret and token never returned.

Review repair (packages 19/20/21/22/31/47): DLQ resend requires an enabled,
test-gated connection and never leaves a letter stuck queued; the resend
counter survives a failed resend so the cap holds; partial pagination fails
closed; OAuth refresh-token rotation is honoured; local apply validates the
site/register and does not re-queue open conflicts; entity mirror identity
covers document/due dates and company; delete connection also removes the
central link/connector/outbox/conflicts.
