# Switching on the declared links (gap 4 of the 2026-12-02 review)

Approved by Ahmed 2026-12-02 (Q1): run `register_link_orphans`, then switch on declared links only where the orphan count is zero, and report the rest.

Plan: no code. The mechanism already exists (`register_link_orphans()`, `GET /registers/links/orphans`, `PUT /settings/register-links` with reason and audit, 0408, 0660, 0712). A migration is not used because the audit row needs a signed-in actor. The runbook `docs/ops/register-links-enforce-runbook.md` lists the steps and the declared links. The check needs the live database; it was not run from the build environment and nothing was switched on. No table, key, permission or migration.
