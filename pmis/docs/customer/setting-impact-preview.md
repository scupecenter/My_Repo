# Affected-preview before saving (EN / AR)

When you save the **idle-task alert** (Settings > Workflow) the **board WIP limits** (Settings > Workflow > Board), the **contractor performance thresholds** (Settings > Registers > Contractors) or the **progress figure colours** (Settings > Dashboard), the confirm step first shows what the new value would change.

- **Idle-task alert**: open tasks now idle, tasks idle with the new value, which become idle or stop being idle, and the longest-idle examples.
- **WIP limits**: the columns that go over the limit or come back under it.
- **Contractor thresholds**: how many contractors are red, amber, good or without enough data now and with the new values, and examples of contractors whose level changes.
- **Progress figure colours**: for each figure (SPI, progress against plan, weekly velocity) in how many scopes of the latest progress snapshots (the project and each region) the colour flips with the new thresholds, and examples of the scopes that change.

It is a count only. Nothing is saved until you type the reason and confirm. If the preview cannot be read, the save works as before.
