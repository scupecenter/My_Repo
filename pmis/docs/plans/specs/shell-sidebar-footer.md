# Spec: sidebar footer

- The sidebar footer shows: product version (newest contract history entry, injected at build time as `__PRODUCT_VERSION__`; empty when the file is not in the build), training state (setting `ui.training_mode`, the same the banner reads), connection state (browser online signal plus the field outbox count read every 15 s: online, offline, sending N), and for a System Admin a System health link to `/admin/logs/system`.
- It shows information screens already have; reads no permission of its own; no API, contract or migration change.
- Tests: `sidebarFooter.test.tsx`.
