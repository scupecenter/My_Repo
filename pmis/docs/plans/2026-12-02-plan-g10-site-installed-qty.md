# Plan: G-10 installed quantity
1. Migration 3900: wh_sync_site_installed, wh_sync_all_installed, two trigger functions, two triggers, ownership, one-time fill.
2. Test wh-installed.test.ts: set from the record, follows edits and deletes, keeps required and dispatched, follows link and active flag, bad values ignored, no right for the application role.
Checked in CI: API tests on PostgreSQL 16, mirrors, db-security suite.
