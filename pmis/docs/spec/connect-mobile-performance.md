# Connect Mobile safe performance

The Connect Mobile UI is the web app packaged by Capacitor
(`apps/web/android`, `apps/web/ios`); `apps/connectmobile` is the
platform-neutral contract/settings library. This change wires the safe
performance rules into the actual mobile surfaces, not only the library:

- **Contract**: `apps/connectmobile/src/perf.ts` — settings with safe
  defaults, request coordinator (dedupe identical concurrent work,
  supersede/abort a search/filter channel), trailing debounce, fixed
  skeleton geometry, smallest-sufficient image variant + lazy policy,
  connection classification, timing percentiles with a warn-first budget,
  and a slow-network simulation used by tests. Exported from the package
  index; concurrent `syncActions` passes over one store share one pass.
- **Runtime mirror**: `apps/web/src/lib/mobilePerf.ts` — the same
  constants and rules inside the app the phone runs, plus the live
  connection class published on `<html data-connection>` from `main.tsx`.
- **Duplicate API requests**: react-query reads dedupe identical
  concurrent queries by key (proven by test on the My Work read);
  non-query mobile work (device-id, push registration, sync) dedupes
  through the coordinator. A settled entry is forgotten — there is
  deliberately **no general response cache, no optimistic update and no
  streaming**.
- **Search/filter**: My Work search and Approvals filter typing are
  debounced (300/350 ms, +250 ms on a slow connection) before they reach
  the server, and `useMyTasks`/`useApprovals` pass the react-query signal
  so the superseded request aborts on the network.
- **Skeleton**: Inbox, Messages thread and the media viewer reserve the
  fixed mobile geometry (56 px rows, 96 px cards, 8 px gap) so content
  arrival does not shift the layout.
- **Images**: media-gallery thumbnails (already the `small` variant) load
  lazily with async decode and fixed width/height; the viewer image
  (medium preview, full size only on request) is eager/high priority;
  the in-app camera caps the long edge at 1920 px at quality 85 before
  upload.
- **Measurement / slow network**: request timings are sampled (bounded)
  and reported at p50/p75/p95 against a warn-first p75 budget of
  2500 ms; CI's perf-budgets job also runs the connectmobile test suite,
  which includes Slow 3G/4G simulation (latency ordering and abort).

Tests: `apps/connectmobile/src/perf.test.ts` (contract, coordinator,
debounce, skeleton, images, classification, measurement, slow-network
simulation, sync dedupe) and `apps/web/src/lib/mobilePerf.test.tsx`
(react-query dedupe + stale abort on the real My Work read, debounce
hook, coordinator, registration dedupe, geometry/images/connection/
measurement).
