# Safe-performance settings completion (PERF-20261213-08/09/10)

Duplicate-request prevention, stale-search cancellation and debounce, fixed-dimension skeletons, and
modern images with lazy loading and a safe fallback now run on stored hierarchical settings
(`perf.ui`, global -> tenant -> project -> role -> user, migration 12083 in the one existing settings
store, no new table). Any signed-in person reads the effective settings and the client applies them at
boot; shared-layer edits need edit on Settings, the user layer is server-derived, and every save is
versioned, audited, rollback-able and exportable from `/perf/settings` with a live preview per item.
The media viewer and library thumbnails go through the one image door (critical never lazy, thumbnails
lazy in a fixed box), and skeleton geometry comes from the stored settings. No general cache, no
optimistic update, no streaming: a shared read is forgotten when it settles.
