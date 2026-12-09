# SEC-ASVS worksheet: OWASP ASVS level 3 + WSTG spot checks

One row per chapter. Verdict: PASS / FAIL / N-A with the evidence next to it (test, doc or config path). The db-security suite (`tests/db-security/run.mjs`) covers the database half of V4/V8; cite its run for those rows. Product: Sham PMIS.

## ASVS L3 chapters

| Chapter | Scope for this system | Verdict | Evidence |
|---|---|---|---|
| V1 Architecture | threat model, trust boundaries of API / web / DB roles | | |
| V2 Authentication | password rules, local sign-in, TOTP two-factor (ADR-0014), session lifetimes | | |
| V3 Session management | token issuance and rotation, idle and absolute expiry | | |
| V4 Access control | door pattern (SECURITY DEFINER only), RLS on every table, delegate limits | | tests/db-security |
| V5 Validation | contract schemas, 422 shape, upload policy | | |
| V6 Stored cryptography | hashes at rest (tokens SHA-256), secrets handling | | |
| V7 Error handling and logging | problem+json shape, audit rows, no stack traces out | | |
| V8 Data protection | field rules, hidden fields, amounts rule, exports gating | | tests/db-security |
| V9 Communications | TLS deployment, HSTS, webhook bearer tokens | | |
| V10 Malicious code | dependency pinning, no eval, template sandbox | | |
| V11 Business logic | workflow engine guards, lock rules, quorum rules | | |
| V12 Files and resources | upload staging, OCR sandbox, download locks | | |
| V13 API | contract versioning, If-Match, rate expectations | | |
| V14 Configuration | settings doors, scoped settings, secrets out of the repo | | |

## WSTG spot checks

| Check | What to try | Verdict | Evidence |
|---|---|---|---|
| WSTG-ATHN | enumeration via sign-in answers, reset flow timing | | |
| WSTG-SESS | fixation, cookie flags, logout invalidation | | |
| WSTG-IDOR | cross-region and cross-user ids on every reader door | | |
| WSTG-INPV | injection on search, filters, template import | | |
| WSTG-CONF | headers, CORS, error pages on the deployed host | | |
