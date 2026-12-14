# UI performance slice

Scope: duplicate concurrent GETs, stale search/filter cancellation with debounce, fixed-size main-screen
skeletons with empty/error states and aria, modern smaller images with fallback and sizes, lazy
non-critical images/routes and never-lazy critical ones. No general response cache, no optimistic
updates, no streaming.

## Requests
- `src/api/client.ts`: identical concurrent GETs (same identity/project/language scope, URL and headers)
  share one in-flight network request; the entry is forgotten on settle, so the next read refetches.
  Mutations (POST/PUT/PATCH/DELETE) and GETs with a body never share; `dedupe: false` opts out.
- One waiter aborting detaches only that waiter; the network request aborts when its last waiter leaves.
- Identity scope rotates with the CSRF token (a new session never shares with the previous one), the
  current project is set from the project directory/default switch, and the language is read live.
- Search (`api/search.ts`), filter values (`api/views.ts`) and the My Work / Approvals filter reads pass
  the React Query signal through, so a superseded term/filter is aborted on the network. Typing is
  debounced through the one shared `useDebouncedValue` (`lib/perf.ts`): search 250 ms, filter 300 ms.

## Settings
`lib/perf.ts` is the one client place: `PERF_DEFAULTS` plus `resolvePerfSettings`, which clamps any partial or
unsafe input to a complete safe object (debounce 0-2000 ms, skeleton rows/cards and fixed heights bounded,
image formats AVIF then WebP, widths sorted and bounded, a default `sizes`, lazy non-critical images on).
The stored completion (PERF-20261213-08/09/10) keeps those settings hierarchically in the one existing
settings store under `perf.ui` (global -> tenant -> project -> role -> user, migration 12083, no new table):
`GET /perf/settings` serves the caller's effective settings to any signed-in person and the client applies
them at boot; shared-layer edits need edit on `admin.settings`, the user layer is server-derived, and every
save is versioned, history-kept, audited, rollback-able and exportable. The surface is `/perf/settings`
with a live preview per item; `POST /perf/plan` returns the compute-only decision (dedupe key, debounce
schedule, skeleton geometry, image plan) under the caller's effective settings. Strict bodies: scope and
permissions are server-derived and never trusted.

## Skeletons and states
`ScreenSkeleton` (header, cards, rows at final sizes, `role=status`, `aria-busy`, polite live region) is
the route `Suspense` fallback and the session-gate fallback, replacing blank pages. `LoadingSkeleton`
gains list/table/cards variants at fixed heights; `EmptyState`/`ErrorState` can reserve the same height
(empty `role=status`, error `role=alert` with retry).

## Images and routes
- `ResponsiveImage` offers AVIF then WebP `srcSet` with `sizes` when variant URLs actually exist
  (explicit sets or a `{format}`/`{w}` template) and always falls back to the original `<img>`; a failed
  original falls back once to `fallbackSrc`. Width/height reserve the box. Non-critical images are
  `loading=lazy` with async decode, critical ones `loading=eager` (never lazy) with sync decode and
  `fetchPriority=high`. When the chosen variant fails, the `<picture>` sources are dropped so the
  fallback/original `<img>` is what actually shows (a kept failed source would hide it).
- A lazy route chunk that fails to load (slow network, or a deploy replaced the chunk while the page
  was open) lands on `RouteErrorBoundary`: the fixed-size error state (`route-error`, role=alert) with a
  retry that reloads the page, because React caches a failed lazy import. Every Routes block is wrapped.
- Wired: sign-in background (first image critical, the rest lazy), sign-in logo (critical), media viewer
  (critical through `ResponsiveImage`, never lazy, reserved box from the stored pixel size), library
  thumbnails (lazy through `ResponsiveImage`, fixed 400x300 box; the server already serves smaller
  WebP/JPEG thumbnails in small/medium sizes).
- Routes: every non-critical page is a lazy chunk; login, session gates, shell, home and portal stay in
  the entry chunk.

## Remaining gaps
- Server-side AVIF generation for media thumbnails and sign-in background/logo variants does not exist
  yet (thumbnails are WebP/JPEG by setting); the client offers AVIF as soon as variant URLs exist and
  never guesses a variant URL. Checking, exact-head audit, merging and operational acceptance remain
  separate gates; no acceptance is claimed here.

## Tests
Two concurrent GETs = one network request and no cache after settle; mutations never share; scope
(identity/project/language) separates sharing; abort semantics; stale search aborted, only the last term
answers; debounce hands on only the last value; settings clamping; image AVIF/WebP order, sizes,
fallback, lazy vs critical; skeleton fixed dimensions and aria; route splitting guard (lazy non-critical,
eager boot screens, skeleton fallback).
