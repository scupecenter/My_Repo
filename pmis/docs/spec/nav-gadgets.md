# Navigation gadgets (N-068, part 2)

Status: built.

Four small helpers in the signed-in frame, each with its own switch in Settings > Screens > Interface:

- Back to top: a button that appears after the page is scrolled down and returns to the top. On by default.
- Focus mode: hides the menu and the top bar so the page is alone; Esc or the button leaves it. Not remembered between visits. On by default.
- Quick-toggle bar: keeps the toggles (focus mode, collapse all, expand all) always in view at the bottom corner. Off by default.
- Collapse or expand all: closes or opens every collapsible section (`details`) in the page area. On by default.

The switches are view choices of this browser (like the menu width) and are kept locally (`pmis.nav.gadgets`). They read and change no data, and no permission or security logic is touched. Strings are in English and Arabic with hover hints.

Where: `lib/navGadgets.ts`, `components/NavGadgets.tsx`, the switches card in `pages/settings/InterfaceSettings.tsx`, the frame in `components/Shell.tsx`.

Not in this PR: the Dashboard section collapse and expand (that is #446), a sidebar group collapse.
