# Field masking for AI and feeds (spec-first; nothing built, no activation)

Status: **design only**. Asked 2026-12-02 in the completeness review; the list shape, its home and the omit rule are decided (below). This document is the whole PR: no migration, no table, no permission key, no code. Stacked on the AI foundation (migration 1661) and sits beside the BI feed: both read row-security-filtered data, and some fields should not leave the system even when the row may.

## The problem
Row security decides which rows a person, the AI prompt builder or the BI feed may read. It says nothing about which fields of those rows may leave the workspace in a prompt or a dataset. A caller with a legitimate row right (say, a contractor company's row) may still not need its phone numbers, bank details or personal IDs inside an AI prompt or a BI export. Today the only tool is the AI redact list (literal substrings), which does not scale to field classes.

## The rule (decided)
- Masking is **declared per field class**, not per prompt: an admin marks fields of a module as masked-for-AI, masked-for-feed, or both, from the same Settings pattern as everything else. The list is configuration; defaults mask nothing until the admin chooses.
- **One** masked-fields list covers both the AI prompt builder and the BI feed. It lives in one new guarded setting `privacy.masked_fields` (there is no `security.field_mask`, and the list is not split between `ai.config` and `integrations.bi_feed`): `{module, field, mask: ai|feed|both}` rows, changed through the same admin door pattern (reason, step-up, If-Match, audited).
- Masking never widens and never narrows what a person sees in the app: it governs only what the AI prompt builder and the read-only feed emit. A masked field is **omitted** (the column leaves as nothing), never replaced by a placeholder or a scrambled value, and it does not count toward prompt size or dataset shape.
- The AI foundation applies the mask where the prompt is built (server side); the feed applies it where the dataset rows are assembled. One mask list, two enforcement points, no per-feature reimplementation. BI access to the feed uses the scope `reports:bi_read`.
- The per-use audit records that masking was on (a flag on the audit row), never the masked values.
- The redact list stays: it covers one-off literal texts; the mask covers field classes.

## How it would be built (after the remaining owner answers)
- The guarded setting `privacy.masked_fields` holding the mask list, as above.
- The prompt builder and the feed's dataset source read the list once per call and drop the masked fields.
- No change to row security, roles or grants.

## Owner questions still open (nothing built before the answers)
1. Does masking need its own permission to manage, or is the existing settings edit right enough?
2. Seed the list with an obvious default class (personal contact fields: phone, personal email, ID numbers) switched ON at install, or everything unmasked until the admin chooses? (The foundation default everywhere else is off; seeding masks ON would be the one exception and needs an explicit yes.)
