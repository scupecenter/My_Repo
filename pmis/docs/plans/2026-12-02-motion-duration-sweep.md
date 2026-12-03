# MO-6 follow-up: fixed-duration sweep onto the motion role tokens (2026-12-02)

Stacks on #946 (MO-6 settings), #929 (MO-3), #901 (MO-1). No migration, no contract change, no setting: the level and speed choices of #946 now reach the places below.

## Converted (role in brackets)
- `styles/index.css` `.pipe-line i` width .6s -> `--motion-slow` (progress fill of the signature pipeline)
- `styles/index.css` `.st .node` transform and border .15s -> `--motion-micro` (hover)
- `styles/index.css` `.gx-row` background .12s -> `--motion-micro` (row hover of the shared grid)
- `styles/index.css` `.auth-card input,textarea` border and shadow .15s -> `--motion-micro` (focus)
- `styles/index.css` `.auth-card .btn-accent` transform and opacity .12s -> `--motion-micro` (press)
- `styles/index.css` `.auth-enter` .5s -> `--motion-panel` (sign-in card entrance; its own curve kept)
- `styles/index.css` `.postlogin-bar i` 2.4s -> `calc(2.4s * var(--motion-speed))` (one-time brand fill keeps its designed duration, scaled by the speed choice)
- `styles/index.css` `.auth-bg-img` opacity and transform .9s -> `calc(.9s * var(--motion-speed))` (sign-in background crossfade, scaled)
- `components/Pipeline.tsx` stroke-dasharray .6s -> `--motion-slow` (progress ring)

## Tailwind utilities (added 2026-12-03)
- `tailwind.config.js` sets the default `transition-*` duration to `--motion-fast` and the easing to `--ease-out`, and puts `animate-spin`, `animate-ping`, `animate-pulse` and `animate-bounce` on `calc(<designed length> * var(--speed-factor, 1))`. Before, the 21 `transition*` class uses (Sidebar chevron, SavedViews chips, dashboard table arrow and others) ran on Tailwind's fixed 150 ms and the 8 `animate-*` uses on fixed 1 s and 2 s. The Off and Reduced kill-switch of `motion.css` still stops them.
- The guard test now also checks the config and fails on any `duration-N` or `delay-N` class in app components.

## Left fixed on purpose
- Converted: the ambient sign-in backdrop loops (drift 26s/32s, flow 9s, pulse 5.5s/6s), the dashboard pipeline pulse (2s) and travel dot (1.8s), the shimmer (1.4s), the celebrate fall (2.6s) and the sign-in stagger delays (.08s/.16s) now run on `--motion-loop-*`, `--motion-celebrate` and `--motion-stagger-*` in motion.css. Loops follow the speed choice only, not the level factor; the Off and Reduced levels still stop them through the one kill-switch of motion.css.
- `design/` and `docs/reference/legacy-dashboard/`: design mockups, not the app.
- Charts and maps already ask `motionReduced` (#946 rollout note).

## Guard
`apps/web/src/lib/motionTokensCoverage.test.ts` fails the build on any new fixed-duration transition or animation in the app styles or inline styles that is not on the tokens or listed with a reason.
