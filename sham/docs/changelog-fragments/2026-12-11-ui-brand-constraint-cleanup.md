## 2026-12-11: The old design value outside the design constraint

**Changed:** Migration 9980 (contract 0.15.9980): the old design value is no longer among the allowed `users.ui_brand` values in the live constraint or in `ui_brands()`; and any remaining row carrying it moves to the current "Sapphire" design as a safety net. It merges after #3876 (its migration 9979 first). Banned passwords carrying the old name remain banned for security reasons, and no feature changes.
