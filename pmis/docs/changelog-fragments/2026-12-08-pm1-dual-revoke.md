## Closing the permission-inheritance bypass between the two roles (P-M1)

### Fixed
- Every narrowing line in `app_grants.sql` now names both roles together, `sham_app` and `pmis_app`: a right granted later to the alias name `pmis_app` (no login) was inherited by `sham_app` through the 8853 membership without the REVOKE lines that named only `sham_app` narrowing it.
- The `idm_revoke_app_writes` call now works on both roles together.
- Two new security checks (RL-INV-10 and RL-INV-11) fail the build if `pmis_app` carries a direct write right outside the reviewed list or any TRUNCATE/REFERENCES/TRIGGER.
