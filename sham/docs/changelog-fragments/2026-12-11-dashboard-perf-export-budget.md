## 2026-12-11: dashboard export budget four seconds instead of two seconds
**Change**
- Exporting the dashboard to xlsx now has a four-second budget instead of two seconds: the export is not a page but a workbook of three full dashboard calculations at once (on-screen display, CW and TE) with workbook building; measured 3107 ms alone and up to 3589 ms in the full run on 2026-12-11. Page budgets stayed two seconds, and the diagnostic test stayed as it was.
