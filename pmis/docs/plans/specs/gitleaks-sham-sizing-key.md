# Gitleaks allowlist: sham-sizing-scenarios-v1

Finding: commit 652b2c7195 (branch build/ren-s4-gsdn-internal), file pmis/tools/capacity-sizer/index.html line 382, rule generic-api-key.

The value is the browser localStorage key name SKEY. It is not a secret. The old name gsdn-pmis-sizing-scenarios-v1 is already allowlisted; REN-S4 renamed it.

Change: one regex line added to the [allowlist] regexes in .gitleaks.toml. No other rule or path changes. No migration, no contract entry.

Check: gitleaks 8.21.2 with --log-opts=--remotes over all branches reports no leaks after the change.
