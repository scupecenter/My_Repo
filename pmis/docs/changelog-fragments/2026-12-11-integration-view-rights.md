## 2026-12-11: Two read-only view rights for integrations and settings (9781)

### Added
- Two new delegable rights: integrations.view (view integrations) and settings.view (view settings); POST /delegations accepts both (0.15.9929).
- A holder of integrations.view reads the integrations screens through the existing view doors, does not write and does not open settings; a holder of settings.view reads the settings screens and does not open integrations.

### Security
- No migration and no new grant; both rights are view-only and use the existing delegation mechanism and the existing authentication path.
