# Field masking for AI and feeds (spec-first; nothing built, no activation)

Status: **design only**. Asked 2026-12-02 in the completeness review; the answers are open. This document is the whole PR: no migration, no table, no permission key, no code. Every new table, policy and permission key below is an open owner question (end of this file), not a decision taken here. Stacked on the AI foundation (migration 1661) and sits beside the BI feed: both read row-security-filtered data, and some fields should not leave the system even when the row may.

## The problem
Row security decides which rows a person, the AI prompt builder or the BI feed may read. It says nothing about which fields of those rows may leave the workspace in a prompt or a dataset. A caller with a legitimate row right (say, a contractor company's row) may still not need its phone numbers, bank details or personal IDs inside an AI prompt or a BI export. Today the only tool is the AI redact list (literal substrings), which does not scale to field classes.

## The rule (proposed)
- Masking is **declared per field class**, not per prompt: an admin marks fields of a module as masked-for-AI, masked-for-feed, or both, from the same Settings pattern as everything else. The list is configuration; defaults mask nothing until the admin chooses.
- Masking never widens and never narrows what a person sees in the app: it governs only what the AI prompt builder and the read-only feed emit. A masked field leaves as nothing (the column is omitted), never as a scrambled value.
- The AI foundation applies the mask where the prompt is built (server side); the feed applies it where the dataset rows are assembled. One mask list, two enforcement points, no per-feature reimplementation.
- The per-use audit records that masking was on (a flag on the audit row), never the masked values.
- The redact list stays: it covers one-off literal texts; the mask covers field classes.

## How it would be built (after the owner answers)
- One guarded setting beside `ai.config` (or a field inside it) holding the mask list: `{module, field, mask: ai|feed|both}` rows, changed through the same admin door pattern (reason, step-up, If-Match, audited).
- The prompt builder and the feed's dataset source read the list once per call and drop the masked fields.
- No change to row security, roles or grants.

## Owner questions (nothing built before the answers)
1. One mask list for both the AI and the BI feed (with an ai/feed/both flag per field), or two separate lists - which?
2. Home of the list: a field inside the guarded `ai.config` (AI only) plus a field inside `integrations.bi_feed` (feed only), or one new guarded setting `security.field_mask` covering both - which? A new setting is a new guarded key; inside existing settings adds no key.
3. Does masking need its own permission to manage, or is the existing `ai` edit right (and the BI feed's System Admin door) enough?
4. Seed the list with an obvious default class (personal contact fields: phone, personal email, ID numbers) switched ON at install, or everything unmasked until the admin chooses? (The foundation default everywhere else is off; seeding masks ON would be the one exception and needs an explicit yes.)
5. Should a masked field still count toward prompt size / dataset shape (an empty placeholder column), or be omitted entirely as proposed?
