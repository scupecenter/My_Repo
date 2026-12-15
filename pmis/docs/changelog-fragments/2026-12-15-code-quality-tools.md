# Code quality tools: Knip, jscpd, Spectral and SonarQube Community

Added pinned Knip, jscpd and Spectral in `pmis/tools/quality/` with configs
(`pmis/tools/quality/knip.json`, `.jscpd.json`, `.spectral.yaml`) and an advisory CI
workflow that counts unused code, copy-paste clones and OpenAPI contract
findings on every pull request and push to main. SonarQube Community runs
weekly and on manual dispatch as a temporary in-job server
(`sonar-project.properties`), no account and no stored secret. See
`pmis/docs/dev/code-quality-tools.md`.
