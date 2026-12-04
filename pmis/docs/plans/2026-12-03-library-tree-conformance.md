# L-Tree: conformance of #1431 to #1438 against the spec (#1424)

Checked 2026-12-03 against `docs/plans/specs/library-tree-view.md` (#1424). Front end only: no migration, no contract change, no permission change. The migration 1371 block of #1437 is not touched.

| Spec item | State | Where |
|---|---|---|
| Collapsible tree, expand/collapse, selected node highlighted | Met | `SideTree.tsx`, `SideTree.test.tsx` |
| Node select filters the list; filters, saved views, search, counts keep working | Met | per-screen tests in #1431, #1432, #1438 |
| Quick search in the tree, jumps to a match | Met | search box, Enter picks the first match |
| Arrows move and expand/collapse, Enter selects | Met | keyboard test; ArrowLeft now has its own test |
| **Typing opens the tree search** | **Gap, fixed here**: a character typed on a node did nothing | `onKey` moves the character into the search box and focuses it |
| Resizable, width remembered per user | **Gap, fixed here**: the saved width was the one at the start of the drag, not the final one | final width kept in a ref and stored on release; test drags and remounts |
| Collapsible to a strip, open state remembered | Met | collapse test |
| Mobile drawer | Met in code, **was untested**: test added | `SideTree.test.tsx` |
| Tree items reachable by keyboard | Improved: one tab stop (roving tabindex) instead of every node | `SideTree.tsx` |
| Trees: Archive type > region > site, Media site > date, Forms stream > form, Site documents type > status | Met | #1431, #1432, #1438 |
| Media map mode shows no tree | Met | `mediaTree.test.tsx` |
| Settings > Screens switch per screen, default ON, no permission change | Met in #1437 (held for the owner: re-grant block of migration 1371) | not changed here |
| Docs: spec, relations-map row, HANDOVER row, EN/AR e2e | Met (spec as-built in #1438) | |

Left as is: an EN/AR Playwright check of resize and typing-to-search (the unit tests cover both; the e2e specs of the three batches keep their scope).
