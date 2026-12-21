# Report external sources (DIRECT-ACT-47, migration 10102)

External https data sources for the Report Center dashboards: an admin configures scope, endpoint link, sealed secret and refresh cadence entirely from the screen, tests the connection, activates or deactivates instantly and deletes the source with its secret. Live reads are scope-checked in the database and pinned-https; the sealed secret is never returned. Activation is admin data entry only.
