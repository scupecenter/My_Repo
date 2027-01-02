# PMO competing prioritisation and decision rights (2026-12-14)

- PMO8-20261214-02: competing demands are ranked by one priority score linking funding, regional crew capacity and risk exposure; allocation binds on both the funding level and free crew slots, with named exclusion reasons. Funding scenarios delegate to this ranking.
- PMO8-20261214-03: decision routing excludes the requester/owner and demand scorers in every PMO type (no self-approval, trigger backstops), and `viewer` is an explicit read-only portfolio level that never decides or writes.
- Migration 12226 (`pmo_competing_decision_rights`) in #3916; live site risk exposure door in #3869.
