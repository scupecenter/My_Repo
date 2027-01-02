## 2026-11-29 (S-2): Enabling the Content Security Policy by default on new servers
**Security**
- The installer enables `Content-Security-Policy` (enforce mode) by default on a new server instead of report-only, so what the policy does not allow is blocked. An upgrade keeps the mode saved in `install.conf`, and the report-only and off modes remain available from the command line. We verified the built application under the enforced mode before the change and no violation appeared.
