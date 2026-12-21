## 2026-12-02 (m208): Base of the reports feed for BI tools (off by default)
**Added**
- Migration 1701: the `integrations.bi_feed` setting (off, row cap 1000, owner accounts) changes only through an audited admin door, a new token scope `reports:bi_read` carried alone and issued only to a named account while the feed is running, a gate checking every call, and an audit entry for every read. No new table, view, table grants, role, or permission key. Details in `docs/spec/bi-feed.md`.
