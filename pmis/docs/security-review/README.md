# Security review package

Date: 2026-12-02. Planning documents for the end-of-work security review. Docs only: this package runs no scan, changes no security setting, and records no finding.

## Contents

- `asvs-5.0.0-l3-map.md` - OWASP ASVS 5.0.0 Level 3 requirement map: all 345 requirements, each marked by section as applicable, conditional or not applicable, with where the requirement lives in the code or docs and an open evidence slot for the review.
- `wstg-test-plan.md` - OWASP WSTG test plan mapped to the same application areas, from the fetched WSTG checklist (published guide is a development version; last tagged release v4.2, 2020-12-03).
- `zap-scan-plan.md` - ZAP automated-scan plan against a local demo instance: what ZAP covers automatically (baseline, API scan from the OpenAPI contract, full scan, automation framework) and what stays manual.

## Sources

- ASVS 5.0.0: https://asvs.owasp.org/ (requirement text from the official 5.0.0 JSON).
- WSTG: https://wstg.owasp.org/ (checklist JSON).
- ZAP: zaproxy.org documentation for the baseline, full and API scans and the automation framework.

## Rules for the review

- Evidence slots stay "Open: to verify in review" until a reviewer verifies them against a running instance and the code.
- "N/A" sections are feature-absent calls verified by search of the codebase (no GraphQL, WebSocket, JWT, OAuth/OIDC, SAML, WebRTC); the review confirms them.
