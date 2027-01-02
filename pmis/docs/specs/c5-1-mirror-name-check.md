# Mirror-name check: CI activation

The mirror-naming rule (a mirror in `db/sql/` carries its migration number)
is written down in `db/README.md`. The check itself is
`tools/checks/check-mirror-names.sh`, with `tools/checks/check-mirror-names.test.sh`:
it fails a change whose changed mirror carries a number other than its
migration number, naming the mirror, the migration and the expected file
name; it fails a changed migration without its mirror; and
`contracts/openapi.yaml` must cite a changed mirror by its current name.
Mirrors a change does not touch keep their numbers until they are touched,
so the older mirrors are unified one change at a time and no unrelated
change fails for them. `db/sql/app_grants.sql` is not a mirror and is exempt.

## Activation step owed

The credential that built this change cannot edit workflow files (GitHub
answers 403, "Resource not accessible by personal access token", for
`.github/workflows/ci.yml`), so the workflow wiring is recorded here
verbatim instead of being applied. A credential with workflow scope must:

1. apply the diff below to `.github/workflows/ci.yml` (job `rls-coverage`:
   `fetch-depth: 2` on its checkout, then the two steps after
   "Migration mirrors (number and bytes, migrations 1291 and up)"),
2. delete this appendix file, and
3. remove the activation sentence from `db/README.md`.

Until then the check runs locally with
`bash pmis/tools/checks/check-mirror-names.sh --base HEAD^1` and its test
with `bash pmis/tools/checks/check-mirror-names.test.sh`, from the
repository root.

```diff
--- a/.github/workflows/ci.yml
+++ b/.github/workflows/ci.yml
@@ -265,6 +265,9 @@
       - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7, pinned by commit (S-5)
         with:
           persist-credentials: false
+          # HEAD^1 is main on a pull request merge commit; the mirror-name
+          # check below diffs against it to see the changed files.
+          fetch-depth: 2
 
       - uses: actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 # v6, pinned by commit (S-5)
         with:
@@ -282,6 +285,19 @@
           node --test tools/checks/check-db-grants.test.mjs
       - name: Migration mirrors (number and bytes, migrations 1291 and up)
         run: bash pmis/tools/checks/check-mirrors.sh
+      # A changed mirror carries its migration number: an older mirror is
+      # brought to the same number in the change that touches it, and
+      # openapi.yaml citations follow the current mirror name. Mirrors the
+      # change does not touch are not checked (see pmis/db/README.md).
+      - name: Mirror names of changed files (mirror carries its migration number)
+        run: |
+          if git rev-parse --verify -q 'HEAD^1' >/dev/null; then
+            bash pmis/tools/checks/check-mirror-names.sh --base 'HEAD^1'
+          else
+            echo "no parent commit; changed-mirror name check skipped"
+          fi
+      - name: Mirror name check tests
+        run: bash pmis/tools/checks/check-mirror-names.test.sh
 
   installer:
     name: Installer scripts (syntax and shellcheck)
```
