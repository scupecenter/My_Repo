# AI and BI stack audit (AI-3, stack part)

Scope: the AI stack (`apps/api/src/ai`, foundation 1661, retention 1662, masking 1843, write 2020) and the BI feed (`apps/api/src/bi`, OData, tombstones), read on the tip of `spec/ai-write`. It extends the audit of what is on main (#1900, `2026-12-02-external-integrations-completeness.md`) and does not repeat it. Design calls are labelled "Instinct as tech lead"; approvals are given in the owner's own channel, not in this file.

## Checked against the owner's decisions

| Decision | Where it holds | Result |
| --- | --- | --- |
| Off by default: no read, no write; admin picks off, read only, or read+write | AI mode gate, write service, tests in `ai-foundation.test.ts` and `ai-write.test.ts` | Holds. |
| Local model and external provider | `ai.client.ts`, `checkAiEndpoint` | Holds; two gaps below, fixed. |
| One masking list, ai/feed/both per field, masked means omitted | masking module, used by AI context and BI feed | Holds. |
| `ai_calls` retention, default 365 days | 1662 | Holds. |
| Write side: `ai.write` default off, four scopes off, approval always | 2020 | Holds. The two tables and the key are new: held from merge until the owner confirms. |
| BI feed: off by default, page cap, read audit | `bi-odata.service.ts` | Holds; one gap below, fixed. |

## Gaps fixed in this PR

1. Redirects on the model call: `callModel` followed redirects, and the provider key travels in the request. Fixed with `redirect: "error"` and a test that the redirect target is never hit.
2. Unbounded stream line: a server that never sent a newline could grow the buffer. A line over 1,000,000 characters is now a bad-stream error, with a test.
3. Unbounded `$filter` on the BI feed: the parser is recursive. A filter over 2000 characters is now a 400, with a test.

## Gaps not fixed here

- Test connection for an admin before activation. A complete build needs an audited door (a function in its own migration, no new table or key). Needs its own PR and number.
- A provider key can be replaced but not cleared. Minor.
- DNS re-resolution between the endpoint check and the call (the webhook sender has the same gap). Needs a pinned-address dispatcher.

## Not verified

- The two AI tests need the full API dependencies and ran in CI only. The BI parser test ran locally and passes.
- The web AI pages were read, not re-run.

## Places covered

AI client, service, features, write service and SQL, masking, BI OData service and parser, AI web pages and settings.

## Places left out

Main-branch integrations (#1900), the provider's own behaviour, any change to permissions or security settings.
