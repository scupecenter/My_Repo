# ERP central framework (#3336, migration 12318)

The ERP sync now registers in the central integration engine (connector `erp`,
link `erp-sync`), enqueues `integration_outbox` rows, resends dead letters
under their original idempotency key, applies inbound records to admin-mapped
local registers as drafts or central conflicts, speaks OAuth2
(client-credentials and refresh-token) and provider-native protocols
(SAP/Dynamics OData, Oracle REST, Odoo JSON-RPC, NetSuite SuiteTalk,
QuickBooks query, Xero), and publishes Mobile summary, Report Center
(`erp_sync_overview`) and relations doors. All off by default, activation
from Settings only, secret and token never returned.
