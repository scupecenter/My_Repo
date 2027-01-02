# Installation and setup (customer guide 10)

> For the customer's system administrator. The system is installed on your own servers (on-prem).
> There is no cloud copy and no other company on your installation: each company has its own
> installation. The system works with any number of projects — 1, 2, 3, 4, 5 or more — with no
> fixed limit, so setup never asks you how many projects you will have.

## 1. What you receive

- The application (web, API and database) installed on your server by the installer.
- One license key, in the form `SHAM-XXXX-XXXX-XXXX-XXXX` (letters A–Z and digits 0–9).
- This guide, guide 11 (backup, restore and audit) and guide 12 (support, SLA and training).

## 2. Installation

The installation is done on your server by the installer (`install-ubuntu.sh`). It creates the
system user and the database, applies the database migrations in order, and checks the health of
the installation before it finishes. Your data and settings are yours and stay on your server.

## 3. The setup wizard

After installation, open Settings > Data > Sales readiness. The wizard has six steps:

| Step | What it is | Required? |
|---|---|---|
| Domain | The address (domain) of your installation | Yes |
| Branding | The visible name and identity of your installation | Yes |
| Identity | How people sign in: Microsoft 365 SSO (OIDC/SAML) with SCIM provisioning, or local sign-in | Yes |
| MFA | Multi-factor authentication: enforced or optional | Yes |
| License | Activate your license key (below) | Recommended |
| Backup | Confirm the nightly backup is running (guide 11) | Recommended |

The wizard completes only when the four required steps are done; it names any step still missing.
You can record a step as done, skipped, or still pending, with a reason each time — every change
is written to the audit log. The banner stays until the wizard is complete; the setting
`sales.setup.show_wizard` turns it off.

## 4. License activation

1. In Settings > Data > Sales readiness, open the License section.
2. Type your key exactly as issued (`SHAM-XXXX-XXXX-XXXX-XXXX`) and the name of the customer it
   was issued to. A perpetual key has no expiry; a time-limited key shows its expiry date.
3. Give a reason and activate.

What is stored: only the SHA-256 fingerprint of the key — the key itself is never stored, never
logged and never shown again (the page shows only the first 8 characters of the fingerprint).
What the license does: it proves the installation was purchased. It does not switch anything off:
an installation without an activated license keeps working, and the page shows "Not activated"
until you activate. There is no subscription, no billing and no usage metering; the license does
not limit projects, sites or users.

The setting `sales.license.expiry_reminder_days` (default 30) says how many days before expiry
the license line warns. Revoking a license needs a fresh re-authentication (step-up) and a reason;
the fingerprint stays recorded as revoked.

## 5. Upgrade and rollback

Upgrades are done on your server (see the operator procedure in `docs/ops/install-upgrade-rollback.md`):

- **Upgrade**: `sudo SHAM_UPDATE_PACKAGE=<package dir> bash pmis/tools/install/update.sh` —
  verifies the vendor-signed update package first (unsigned or tampered packages are refused;
  there is no plain-pull update), then applies the new database migrations, rebuilds and
  restarts. Your data and settings are kept. A backup is taken automatically before anything
  changes.
- **Rollback**: `sudo bash pmis/tools/install/rollback.sh` — back to the previous release; with
  `--with-db` also restores the database from the pre-update backup (everything entered after the
  backup is lost; the current database is renamed, never dropped, so it can be put back).

After either one, record the run in Settings > Data > Sales readiness (kind, from/to version,
status, the backup reference, a reason). The installed version shown on the page moves only on a
successful recorded run.

## 6. What the installation enforces

Encryption at rest, row-level security with definer-only writes, an append-only audit log with a
hash chain, and step-up re-authentication for the sensitive actions (license revoke, restore
request). No data-protection or load claim is made in this guide: those are verification items,
not promises.
