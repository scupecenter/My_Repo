## Product wording: Grid power and Optical fiber names

### تعديل
- The words the user sees now use generic names only: Grid power (الشبكة الكهربائية) and Optical fiber (الألياف الضوئية) for the registers, teams, scopes and parties, with either Arabic company name deleted. 161 locale values changed against the base (81 English, 80 Arabic) and 21 pure-prose OpenAPI description lines changed; no code identifier, key, scope value, enum, error code, path, schema name, migration, seed or stored datum changes.
- A new test (`noLegacyPartyNames.test.ts`) asserts that no locale value in either language contains an old party name, including either Arabic company name, so the wording cannot come back.
- The full replacement record — every changed value, every OpenAPI description line, and everything deliberately left unchanged with the reason — is in `pmis/docs/reference/product-wording-replacements.md`.
