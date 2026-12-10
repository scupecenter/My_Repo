# Fix the self-referencing Mirror line of 1462_dash_pinned_cards_card

Both copies of migration 1462 (`apps/api/prisma/migrations/1462_dash_pinned_cards_card/migration.sql` and its byte-identical mirror `db/sql/1462_dash_pinned_cards_card.sql`) carried a `Mirror:` comment that named the migration file itself instead of the mirror. The comment now names `db/sql/1462_dash_pinned_cards_card.sql` in both files, which stay byte-identical. Comment-only; no SQL changes.
