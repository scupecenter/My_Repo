# DAY1-6: Rename Site 360 to Site Master in the code and the UI

Owner decision 2026-11-25: Site 360 is now Site Master. The database names were renamed in 0157/0158, with the old names kept as aliases. The rest is in two parts, both without a migration:

- Code: the web sends the saved-view and filter screen keys `site-master-<menu>`. The server stores views under the new key and reads the old `site360-<menu>` key as the new one for one release, so no saved view is lost.
- Label: the nav entry of the register page (`nav.sites_all`) reads **Site Master** (EN) and **سجل المواقع** (AR), decision D82.

Kept for one release: the API paths `/site360` (aliases), the old Settings links `site360` and `site360-columns` (they redirect), and the old screen keys.
