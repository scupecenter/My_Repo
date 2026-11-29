# Select to Chooser, part 9: register link pickers

Stacked on part 8. Same pattern as parts 1 to 8.

## Covered
- P4cPanels: dismantle order, warehouse order (receipt), closing RN, advance, supplier party, risk entity, and the generic RecordLinkSelect (`reg-field-<field>`). 7 selects.
- Chooser and ChooserSelect gain `invalid` (aria-invalid) and `inputId` (so label htmlFor works).

## Stays native
- FilterBuilder, ColumnDialog, FormatRulesEditor, and short fixed lists: option lists are short or fixed and are inside dialogs that tests drive with selectOptions. Follow-up parts cover the data-driven ones.

## Tests
p4c.test.tsx and recordLinkSelect.test.tsx use the Chooser panel and option testids.
