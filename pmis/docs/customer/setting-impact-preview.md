# Affected-preview before saving (EN / AR)

When you save the **idle-task alert** (Settings > Workflow) the **board WIP limits** (Settings > Workflow > Board) the **contractor performance thresholds** (Settings > Registers > Contractors), the **health index bands** (Settings > Dashboard) or the **expiry radar** (Settings > Alerts > Expiry radar), the confirm step first shows what the new value would change.

- **Idle-task alert**: open tasks now idle, tasks idle with the new value, which become idle or stop being idle, and the longest-idle examples.
- **WIP limits**: the columns that go over the limit or come back under it.
- **Contractor thresholds**: how many contractors are red, amber, good or without enough data now and with the new values, and examples of contractors whose level changes.
- **Health index bands**: the latest weekly snapshot of the health index, for the whole project and for each region, coloured by the current bands and by the new ones, with the regions whose colour changes. The live score is not recalculated and old snapshots are not rewritten.
- **Expiry radar**: for each register and date field, how many approved records (and active warehouse items) are inside a notice window today now and with the new setting, and how many enter or leave the window. Notices already sent are not sent again.

It is a count only. Nothing is saved until you type the reason and confirm. If the preview cannot be read, the save works as before.
