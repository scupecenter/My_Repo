## 2026-12-05: Photo stamp fields from the server (MB-02)

**Security**
- The site fields (code, name, address, recorded coordinates) and the engineer name in the in-app camera stamp are now written from the database and override what the device sends, before printing on the photo and before saving, to prevent stamp forgery. The device coordinates, capture time and task text stay as the device sent them. No migration, setting or new permission key.
- An in-app camera photo with no client stamp now has its stamp filled by a database trigger (migration 7224: site, recorded coordinates, engineer and task). The stamp field on a snag photo always exists (null when there is no stamp).
