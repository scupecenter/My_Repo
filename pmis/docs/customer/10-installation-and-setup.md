# Installation and setup (customer guide 10)

> For the customer's system administrator. The Telecom Asset Lifecycle Management (ALM)
> Platform is installed on your own servers (on-prem). There is no multi-tenant cloud copy
> and no metering: each company has its own installation. The hierarchy is Steering
> Committee, Portfolio Management, direct projects or optional Programs, PMO & Governance,
> Project Delivery (PMIS), Asset Handover & Custody, and Operations & Maintenance (O&M).
> The system works with any number of projects, with no fixed limit.

## 1. What you receive

- The application (web, API and database) installed on your server by the installer.
- One license: either a vendor-issued licence key, or a vendor-signed license document you import (section 4). A signed license may limit seats and modules; it never limits projects or sites.
- This guide, guide 11 (backup, restore and audit) and guide 12 (support, SLA and training).

## 2. Installation

The installation is done on your server by the installer (`install-ubuntu.sh`). It creates the
system user and the database, applies the database migrations in order, and checks the health of
the installation before it finishes. Your data and settings are yours and stay on your server.

**First System Admin.** While no System Admin exists, the installer asks on the server for that person's full name and email, an optional employee ID (4 digits) and phone, and a password (12 to 128 characters, not containing the email, ID or phone, and not a common password), and creates the account. Sign in first with that email (or the employee ID, when given) and the password you typed; that account then creates everybody else in Users & Roles. Two-factor (TOTP) starts off for this account and nobody switches it on or off for themselves, so create a second System Admin, who can turn it on for the first. When a System Admin already exists the installer asks for none of this and creates no account.

## 3. The setup wizard

After installation, sign in as the first System Admin (section 2) and open Settings > Data > Sales readiness. The wizard has six steps:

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

After the wizard, configure hierarchy, PMO type, positions, regions, calendars,
registers, workflow, and notification policy in Settings. External services
stay off until an administrator enters their data or sealed key on the
connector screen, passes Test Connection for the exact saved settings, and
activates them. No server file, environment variable, or extra code is needed
for activation; deactivate and delete are on the same screen.

## 4. License activation

1. In Settings > Data > Sales readiness, open the License section.
2. Type your key exactly as issued and the name of the customer it
   was issued to. A perpetual key has no expiry; a time-limited key shows its expiry date.
3. Give a reason and activate.

What is stored: only the SHA-256 fingerprint of the key — the key itself is never stored, never
logged and never shown again (the page shows only the first 8 characters of the fingerprint).
What this key does: it proves the installation was purchased. On its own it does not switch
anything off: an installation without an activated license keeps working, and the page shows
"Not activated" until you activate. There is no subscription, no billing and no usage metering,
and this key does not limit projects, sites or users. Limits, when your purchase has them, come
only from the signed license below.

### Signed license (seats, modules, expiry)

When your purchase is issued as a signed license document instead of (or after) a key, import it
in Settings > Data > Sales readiness > Protection, in the signed-license import form. The
signature is verified on your server, offline, against the vendor key shipped with the system;
an unsigned, forged or altered document is refused and recorded, and the license already in
force stays in force. A verified import replaces the previous license; importing the same
document again changes nothing.

What a signed license can gate, and only for **new** use: adding an active user past its seat
limit, opening a module outside its module list, and new seat or module use after its expiry
date plus its grace days. Existing users, your data and the settings screens keep working in
every case — there is no remote switch and no kill-key, and an admin can always import a renewed
signed license. The Protection screen shows the status (active, in grace, expired, unsigned or
not activated), seats used and remaining, the modules, and the expiry and grace dates, and its
settings (`sales.protection`) switch each gate and its notifications on or off. With no signed
license imported, no seat, module or expiry gate applies at all.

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
