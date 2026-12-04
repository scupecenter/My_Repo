# Add card on register boards

At the foot of every column of a register board a dashed "Add a card to <column>" button opens the new-record form with that column's value already set. On a board grouped by a status field every column with a value has it; on the board grouped by state only the draft (entry) column has it, because a record always starts as a draft. Nothing is saved until the form is saved or submitted; the server checks who may create, as for the New button.

Switch: Settings > Interface > Add card on boards (on by default). Migration 1105 adds the section `board_add`.
