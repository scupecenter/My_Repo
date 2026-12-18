# Genericize country and city names in code comments

Status: built in this PR. Comment lines and test titles only.

No code token, string, fixture, setting, migration, grant or contract line changes.

## Scope

- Comment text in `apps/web/src`, `apps/api/src`, `apps/api/test`, `tests` and `tools`: the country name becomes "the country", the adjective becomes "national", cities become "City A", "City B", "City C".
- Titles of `it`, `describe` and `test` calls (title text only).
- A script edited only the text after a comment marker (or the title string) and asserted that the code part of every line is unchanged.

## Left as is

Applied migrations and `db/sql` mirrors (their bytes are fixed), `schema.d.ts` and `openapi.yaml` (the region enum values are part of the contract), the `Africa/Tripoli` time zone, product text, mock and fixture strings, historical plans and specs. A second PR handles the mock and test phrase strings once CI is green.
