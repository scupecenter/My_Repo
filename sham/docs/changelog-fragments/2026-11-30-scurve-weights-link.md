## 2026-11-30 (changed): The "Open project status" link in the S-curve opens the weights screen
**Changed**
- The link in the S-curve card used to open `/settings/weight-sets`, and that address redirects to `/admin/settings/weight-sets`, which has no screen, so Settings showed with empty content. It now opens `/admin/settings/sla/weights`, the actual place of the weight sets.
- Nothing changed in permissions, data or the API. Only the link destination.
