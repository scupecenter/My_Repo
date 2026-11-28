# ADR 0018: No AI features

- Status: Accepted, 2026-11-28 (owner decision, company policy).

## Context
Suggestions, summaries and assistants built on AI models are common in new products. The company policy does not allow them.

## Decision
1. The product has **no AI or machine-learning feature of any kind**: no assistant, no generated text or summary, no automatic classification, no model call from the API or the web app.
2. Smart behaviour is built from **rules the owner can read and set**: thresholds, schedules, checks, warnings and drafts that a person confirms.
3. No pull request proposes an AI feature. A review that finds one asks for its removal.

## Consequences
- Warnings, drafts (for example a draft purchase request from a stock shortage) and scores use fixed rules and Settings.
- No data leaves the system for a model service. The only outbound connections are the ones listed in `docs/customer/03-architecture-and-data.md` (sign-in, mail relay).
