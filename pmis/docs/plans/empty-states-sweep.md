# Plan: empty states sweep

1. Audit: scan `apps/web/src` for empty-case branches (`length === 0`, `!x.length`) that render plain text.
2. Replace each panel-level text with `<EmptyState testid title />`, keeping the key and test id.
3. Skip the excluded areas listed in `specs/empty-states-sweep.md`.
4. Gates: esbuild parse, duplicate-import scan, vitest on every test that imports a touched file.
5. Follow-up (not in this PR): list-item empties inside dropdowns and a compact EmptyState variant.
