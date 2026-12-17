# scanTarget: one code-to-record resolver (items 3 and 5)

`apps/web/src/lib/scanTarget.ts`. Pure and offline: the caller passes the candidates it has (device copy), the helper returns `match`, `ambiguous` or `none`.

- Exact match on the code (case-insensitive), never a prefix: ANT-9 does not list ANT-900. If no code matches, aliases (serial no., label address) are tried the same way.
- A scanned link reads as its `record` / `code` query value or last path part; a `kind:code` label reads as the code.
- `none` maps to `scan.not_found` ("not in the copy on this device, sync now, or type it"), `ambiguous` to `scan.ambiguous`; EN and AR text added.
- No UI change in this PR. The Scan button (ScanButton) is unchanged; item 3 and the equipment check-out/in kind build on this helper. Typing in a search box stays a search.
