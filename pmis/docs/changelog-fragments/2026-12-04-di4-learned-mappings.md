---
ar: الأسماء المقبولة في طابور المراجعة تُحفظ كأسماء مستعارة مُتعلَّمة
en: Names accepted in the review queue are kept as learned aliases
---
Restores the DI-4 part of closed PR #952 (the rest is carried by open #2159). Migration 4158 (mirror `db/sql/4158_learned_mappings.sql`). A name accepted in the intake review queue is kept as an entity alias with `source` `learned`; the next file that writes it is known at once (`already_known`). `ImportAlias` gains the optional `source`; the alias list shows a "Learned" chip. No permission change.
