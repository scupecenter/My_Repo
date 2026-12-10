# Plan: fix the self-referencing Mirror line of 1462

1. Replace the `Mirror:` comment line with one naming `db/sql/1462_dash_pinned_cards_card.sql` in both files.
2. Verify the two files stay byte-identical (what the mirror-files test asserts).
3. No SQL, contract or permission changes.
