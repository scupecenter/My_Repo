# Spec: board swimlanes by any list field and card fields (0992)

- On a register board the swimlane can follow any list field of the register: URL `lane=f:<code>`, lanes drawn in the order of the field's list, records without a value in a Not-set lane last. The plain `none` and stage lanes stay as they were.
- Each card can show up to 4 fields: URL `cf=code,code`, chosen in the Card fields menu from the fields the register lists in Settings > Registers.
- Both keys live in the URL and in saved views (layout keys `lane`, `cf`), so a saved board reopens with the same lanes and card fields.
- No migration, no API change; grouping is client-side over the loaded rows.
