# Plan: favourite UI profile

Owner decision as relayed by the coordinating agent, 2026-11-29 (option 1): build it fully (save, name, switch, delete), per-user storage plus an admin default, configurable in Settings, reusing the comfort-switches mechanism.

Covered: personal profiles on the server, favourite applied after sign-in, switch, rename, replace, delete (hidden), reset to the defaults; admin default profile for the choices a browser has not set.
Excluded: language and theme (they already have their own server preference), sharing a profile with other people, per-role defaults, any change to what a feature does.
Connections checked: `lib/uiExtras.ts` (the six comfort switches and their 0876 default), `lib/motion.ts`, the celebrate, swipe, menu and site layout browser keys. Settings guarded-keys trigger and audit pattern from 0829 and 0876; personal table pattern from 0741.
