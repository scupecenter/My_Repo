# Code quality tools: Knip, jscpd, Spectral and SonarQube Community

Added pinned Knip, jscpd and Spectral in `pmis/tools/quality/` with configs
(`pmis/tools/quality/knip.json`, `.jscpd.json`, `.spectral.yaml`) and an advisory CI
workflow that counts unused code, copy-paste clones and OpenAPI contract
findings on every pull request and push to main. SonarQube Community runs
weekly and on manual dispatch as a temporary in-job server
(`sonar-project.properties`), no account and no stored secret. See
`pmis/docs/dev/code-quality-tools.md`.

Spectral repair (no migration): the OpenAPI contract's 147 errors and 348
warnings measured the same day are fixed in the contract itself — plain
booleans instead of unresolved explicit bool tags, a valid `return_to`
pattern, a description and tags on every operation, the missing global tag
definitions and no duplicated `ErrorCode` entries — and
`pmis/apps/web/src/api/schema.d.ts` was regenerated to match. Spectral now
reports 0/0 and gates CI at `--fail-severity warn`.
