## Product wording: generic power and fiber names

### تعديل
- The words the user sees now use generic names only: the power register and team, and the fiber register and team. 146 locale values changed (75 English, 71 Arabic) and 30 pure-prose OpenAPI descriptions changed; no code identifier, key, scope value, enum, error code, path, schema name, migration, seed or stored datum changes.
- A new test (`noLegacyPartyNames.test.ts`) asserts that no locale value in either language contains an old party name, so the wording cannot come back.
- The full replacement record — every changed value, every OpenAPI description, and everything deliberately left unchanged with the reason — is in `pmis/docs/reference/product-wording-replacements.md`.
