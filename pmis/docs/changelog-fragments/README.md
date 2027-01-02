# Changelog fragments (N-027)

One small file per PR instead of every PR editing the top of `CHANGELOG.md` (the cause of most merge conflicts there).

- Name: `YYYY-MM-DD-short-name.md`. Content: the entry as it would go in `CHANGELOG.md` (title line starting with `## `, then the headings Decisions, Added, Changed, Security, Open as needed).
- A PR adds its own fragment and does not touch `CHANGELOG.md`.
- The owner (or the final-review agent) joins the fragments into `CHANGELOG.md` when merging: `node tools/assemble-changelog.mjs` prints the fragments, newest first, ready to paste under the intro of `CHANGELOG.md`. The script never writes a file.
- `README.md` here is not a fragment. Existing entries stay in `CHANGELOG.md`.
