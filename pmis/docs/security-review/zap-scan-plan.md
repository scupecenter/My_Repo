# ZAP automated-scan plan (local demo instance)

Date: 2026-12-02. Source: ZAP documentation (zaproxy.org docs: baseline scan, full scan, API scan, automation framework), fetched for this package.

Status: plan only. No scan has been run, no ZAP configuration exists in this repo, and no security setting was changed for this package.

## Target

A local demo instance of the application (installer default, CSP in its default report-only mode). Never a production or shared instance: the full scan performs real attacks.

## What ZAP covers automatically

1. Baseline scan (`zap-baseline.py`): passive scan plus a short spider (1 minute default). Safe against any instance. Catches missing headers, cookie flags, passive information leakage. Maps to ASVS V3.4, V13.4, V14.3 areas.
2. API scan (`zap-api-scan.py`): imports `contracts/openapi.yaml` and runs an active scan tuned for APIs (skips XSS). Covers V4.1/V4.2 surface. Needs an authenticated context: `-n context_file` and `-U user` for scans as a signed-in user.
3. Full scan (`zap-full-scan.py`): active attacks on the spidered routes. Long-running; local demo instance only.
4. Automation framework (YAML plan) for repeatable CI-style runs: jobs spider, spiderAjax, openapi, passiveScan-wait, activeScan, alertFilter, exitStatus; authentication via browser or client script; session management via headers for the /api cookie session.

## What stays manual (ZAP does not cover)

- Authorization matrix and RLS: permission-key and row-visibility checks need the WSTG authorization/session tests with real roles.
- Business logic: approval engine, workflow versions, idempotency, register rules (WSTG Business Logic).
- MFA, step-up, passkeys, new-device and lockout flows (WSTG Authentication).
- Cryptographic configuration beyond what passive checks report (WSTG Weak Cryptography).
- Log integrity and audit completeness (ASVS V16).

## Proposed cadence (for the review to decide)

Baseline on every build of the demo instance; API scan when `contracts/openapi.yaml` changes; full scan before a release. Alert filters and exit status recorded in the automation YAML once agreed.
