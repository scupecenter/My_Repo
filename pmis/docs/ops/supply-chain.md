# Supply chain (S-5 of the security review)

## GitHub Actions are pinned by commit

Every `uses:` in `ci.yml` and `security.yml` names a full commit SHA, with the readable tag in a comment (`# v4, pinned by commit (S-5)`). A tag can be moved by whoever owns the action; a commit cannot. Dependabot already opens weekly pull requests for github-actions, and it updates a SHA pin together with its comment, so updates keep working the same way as before.

## Dependency scanning

- grype (security.yml) fails on high and above, as before.
- New: `npm audit --omit=dev --audit-level=high` on both apps, same bar, in the same job. Development dependencies are excluded: they never reach the server.

## SBOM and checksums

The dependencies job writes an SPDX SBOM of the production dependency tree of each app (`npm sbom --sbom-format spdx --omit=dev`) with a SHA256SUMS file, uploaded as the `sbom` artifact on pushes to main (90 days). There is no separate release artifact: a deployment is the git checkout installed by `npm ci` on the server, so the lockfile tree recorded in the SBOM is exactly what a server runs.

## Images

The product uses no Node or postgres container images (the installer sets both up natively), so there is nothing to pin by digest there. The one container CI uses, `semgrep/semgrep`, is pinned by digest (`1.95.0@sha256:...`), so the exact image bits cannot change under the tag.

## Two vulnerability sources

`npm audit` (production trees, `--audit-level=high`) is cross-checked by `osv-scanner` (pinned binary, checksum-verified at install) run against the same production SBOMs. The job fails on HIGH or CRITICAL findings from either source.
