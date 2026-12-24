# Automation suite (AUTO-02 / AUTO-03 / AUTO-04)

Settings > Alerts > Automation suite. Everything is **off by default**; a System
Admin (or `admin.settings` editor, with step-up and a reason) turns each engine
on from the screen. No server setup and no extra code after activation.

## AUTO-02 — Predictive SLA alerts

- Sources: Permit to Work (`valid_to`), HSE certificates (`expiry_date`), PPE
  inspection (`inspection_due`), Warranty/DLP (`end_date`, or start + months),
  PMO gates (manual gate watches from the screen, plus held/recycled stage
  gates due after the configured gate SLA days).
- Lead times are configurable (`lead_hours`, default **48 then 24 hours**);
  each item alerts once per lead bucket (deduplicated in the database).
- Channels reuse the existing engines: in-app/mobile notification to the named
  approver, and the already-configured chat channels
  (event `sla_breach`). A channel that is off or unconfigured is recorded as
  failed on the alert, never silently dropped.
- One-tap approval: the message carries a signed, expiring, **single-use**
  link. It opens the approval page; the signed-in named approver (or a System
  Admin) approves or dismisses. The nonce is consumed in the database and the
  decision is audited.

## AUTO-03 — Zero-touch compliance packs

- Triggers (each switchable): steering committee decision, PMO stage-gate
  decision, project closure (closure gate `go`).
- On each new decision a pack is queued automatically and archived as a document file
  containing minutes, attendance (votes), the decision, the approval chain
  (reviews / gate rounds) and the audit trail.
- The document is rendered by the existing PDF engine; if that engine is off, a
  built-in renderer produces the pack so archiving never blocks.
- Each pack stores its SHA-256 and an HMAC signature over hash + signer name;
  download returns `X-Pack-Sha256`. Archiving is audited.

## AUTO-04 — Nightly reconciliation (this system / external finance system / external issue tracker)

- Runs nightly at the configured hour/timezone (default 02:00 in the configured timezone),
  or on demand with **Run now**.
- System snapshot: latest register records with their external-tracker-key / finance-reference
  fields (field names configurable). External finance system: open conflicts from the existing
  integration reconciliation doors. External issue tracker: REST search (query configurable) with
  a sealed, write-only API token entered on the screen.
- Differences: External issue with no system record, system link missing externally,
  status mismatch, open external finance conflict.
- **Report on difference only**: a clean run is recorded silently; differences
  are sent to the configured chat channels and listed on the screen.

## Security

- New tables are RLS-forced, owner `pmis_definer`, reachable only through
  `SECURITY DEFINER` doors; reads need `admin.settings` view or the signed
  scheduler job, writes need `admin.settings` edit + reason (+ step-up for
  settings). Every mutation writes an audit row.
- The external tracker token is encrypted at rest and never returned by any read.
- Approval tokens are HMAC-signed, expire, and are single-use.
