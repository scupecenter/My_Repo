

Phone layout (2026-12-04): the warehouse item, movement, stock and dispatch tables already scroll sideways inside their card (`StandardTable`) and the tab bar scrolls. The gate log and demand tables had no scroll container and widened the page on a narrow screen: both now sit in an `overflow-x-auto` wrapper. The vendor list is two narrow columns and needed no change.
