# Health score chip (R2-15)

A small chip with the site health score and its colour beside the site name on the Site page. Same number and bands as the Dashboard site health card (0.15.0884): it reads `GET /dashboard/site-health/{site_id}`, so it needs no new endpoint and no migration.

- Hover: the score, the band and the four factors (tasks, documents, snags, delay). Click: opens the Dashboard.
- Hidden when the person cannot read the dashboard (403), the site is unknown (404), the site is not scored yet, or the switch is off.
- Setting: personal switch "Health score chip" in Settings > Screens > Interface > On this device. Stored on the device, default off. Hidden in print.
- Where it applies: Site page header. Where it does not (yet): the Sites list and Companies (contractor) need a list or aggregate endpoint; planned as follow-ups R2-15b.
- No permission or security logic changes.
