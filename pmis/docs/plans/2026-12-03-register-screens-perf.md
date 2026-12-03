

Phone layout (2026-12-04): the warehouse item, movement, stock and dispatch tables already scroll sideways inside their card (`StandardTable`) and the tab bar scrolls. The gate log and demand tables had no scroll container and widened the page on a narrow screen: both now sit in an `overflow-x-auto` wrapper. The vendor list is two narrow columns and needed no change.

Phone layout, register screens and dashboards (2026-12-04, 360px): `RegisterGrid`, `DocumentsGrid`, `WideTable` and the Sites master list each already scroll inside their own container with a sticky header and first column, so none widens the page. Two gaps fixed: buttons, fields and tabs were about 32px high (now 44px on touch screens, `styles/index.css`), and the dashboard filter bar, when the person pins it, covered most of a phone screen (it now pins from the small breakpoint up). Checked by source tests only (no layout in jsdom); a real-device pass is still open.

Supplier returns list (2026-12-04): `GET /warehouse/rma` read at most 500 returns with no sign that it was cut. It now answers `truncated` (additive, contract 0.15.RMANUM) and the tab shows the cut note. The supplier picker (`GET /warehouse/rma/suppliers`, 500 active suppliers) is left as is: a picker over more than 500 suppliers needs a search box, which is a design decision.
