# ARCH46-28/29/30/33/34/35/36 — security gates, mandatory idempotency, external audit anchor

- Definer debt gate blocks new unguarded writing SECURITY DEFINER functions (no warning mode);
  the baseline may only shrink and stale rows fail.
- RLS gate: renamed tables keep their state, policy/deny-all classification is measured,
  allow-list entries need a reason and stale exemptions fail; negative fixtures prove each shape.
- gitleaks: no whole-path allowlist; reviewed synthetic values stay fingerprint-only.
- No default admin password fallback in the walkthrough seed or the authenticated scan tool.
- Idempotency-Key is mandatory on mutating operations (Settings > Security > Limits,
  `idempotency.required_mode`, default refuse); the web client always sends a stable key.
- Audit/security chain heads ship HMAC-signed to the external anchor destination configured on
  the server, with Settings switches for enable/require/retention; anchor failures are errors.
- New silent catches and weak/source-text tests fail CI against a shrink-only baseline.
