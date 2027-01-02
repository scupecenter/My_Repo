## Security: Inbound integration gates require proof inside the database

- Security: the inbound receive doors (inbound_receive and inbound_reject) used to settle for signature verification in the application layer; they now require a signed job context named inbound_receive that the application permission cannot generate by itself, and the dashboard reader inbound_overview_json now requires the System Admin permission like admin_inbound_overview (audit 2026-12-08 on #2101, migration 9421).
