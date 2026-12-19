# Select to Chooser, part 8: register layout options, derive rules, alert rules (no migration)

Data-driven single choices move to the one Chooser (`ChooserSelect`); the saved ids and URL params are unchanged.

Done (12): Register layout options (chart axis, chart measure, pivot rows, pivot columns, pivot measure, calendar date field, board grouping), Derive rules (target register, source register, source value, link field), Alert rules (module).

Kept as native selects on purpose: chart kind, board swimlane (two to three fixed values), alert kind, audience, operator (fixed lists), Warehouse vendor and boolean custom values (short fixed lists), Profile (language, theme, brand, sidebar), SLA bulk and filter units (fixed lists), Document library kinds (fixed lists).

Tests moved to the chooser with `pickChooser`; the register views e2e picks the board grouping through the chooser option.

Left for later parts: filter builder, column dialog, format rules editor, P4c panels, dashboard filters, status updates, log filters, site snags and documents, saved views, access guide.
