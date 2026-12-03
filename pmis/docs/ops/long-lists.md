# Long lists render only what is on screen (N-022)

Long tables keep scrolling smoothly because only the rows near the viewport are drawn. This uses the same windowing as the Sites list and the task grid (`useVirtual`); there is no new setting and no new request.

- Applies to: the Grid view of a register, the documents grid, the security log, every standard table of a detail screen (`StandardTable`, e.g. the warehouse item table), the announcements list, the warehouse demand table and the comparison diff list of a master import.
- A table of up to 150 rows draws every row as before. Above 150 rows, only the visible rows plus a margin are drawn, and two blank spacer rows keep the scroll bar the right length. Row numbers stay true (row 520 is still numbered 520).
- Search, filters, sorting, export and "load more" are unchanged: they act on the loaded data, not on the drawn rows.
- A row that wraps to more lines than one is a little taller than its estimate; the scroll bar length is then approximate, never wrong in content.

Where else it is used already: Sites, the task grid and the register batch screen.
