## 2026-12-09: Authenticated active ZAP scan locally
**Security**
- Authenticated active ZAP scans of a local demo instance are now possible (`tools/zap/authenticated-scan.mjs`): it sets up ZAP's JSON authentication and forced-user mode so the scanner attacks the API endpoints signed in. First run: zero high, medium and low alerts. No migration, no application code change.
