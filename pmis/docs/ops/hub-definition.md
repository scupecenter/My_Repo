# Hub definition (LH-8)

The Data hub and the Finance hub draw their widgets from one shared definition: a list of entries (id, shown or not, how it draws) rendered by one grid and one widget card (`components/HubWidget.tsx`). An entry is shown when its Settings switch is on and the caller has access, exactly as before.

- Settings: unchanged. Data hub and Finance hub widget switches stay in Settings > Screens.
- No migration, no API change, no change to rights. Test ids of each hub are unchanged.
- Adding a widget to a hub: add one entry to its definition.
- Finance hub widgets today: advances, invoices, budget, outstanding, links, templates.
- The custom registers hub is a list of registers, not widgets, so it is not part of this.
