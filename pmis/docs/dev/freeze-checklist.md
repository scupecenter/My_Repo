# Freeze checklist: bulk renames and the baseline squash

Use this when a change touches many files at once (a naming sweep, the project folder rename, or collapsing the migrations into one baseline). Pull requests are frozen while it runs.

## Before

1. The pull request queue is empty and every open pull request is merged or closed. Nothing new is opened until the checklist ends.
2. Record the current state: highest migration number, contract version, counts in HANDOVER.md.
3. For the baseline squash only: keep the old migration folders until step 7 passes.

## During

4. Run each rename or squash as a script, one area at a time, so each commit can be read and repeated.
5. Do not change security, permission or row-level-security SQL while renaming. The baseline must copy it verbatim.

## After each step, regenerate and verify

6. Rebuild generated files and commit them:
   - `python3 tools/docs/gen-docs.py` (ERD and API reference; CI fails when they are stale).
   - Any pinned versions or checksums the repository stores (container image digests, action versions): regenerate them with the command documented next to them.
   - `python3 tools/release/merge-fragments.py --apply` and `bash tools/release/release-notes.sh --check`, when changelog or history fragments are waiting.
7. Run the full checks:
   - empty database: apply every migration (or the baseline) on a fresh database;
   - the database security tests, with results identical to before the step;
   - the fresh-install job and `tools/check-migrations.py`;
   - the naming check (`tools/check-neutral-docs.sh`).
8. Only then lift the freeze and update the counts in HANDOVER.md and CHANGELOG.md.
