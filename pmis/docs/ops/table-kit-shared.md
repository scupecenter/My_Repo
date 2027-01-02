# One source for frozen columns and row padding

The Sites wide table and the Documents grid now take their frozen identity columns (pin) and row padding (rowPad, by the Settings > Display density) from TableKit, like the other grids. Their markup stays a real table because of the grouped headers. No data, rights or setting change; the Documents grid rows now follow the density choice.

The wide table (registers, Site Master) and the documents grid are laid out as grids of fixed-width column tracks. The # and Site ID columns stay pinned. A long value is cut with an ellipsis; open the cell or hover it to read it all.
