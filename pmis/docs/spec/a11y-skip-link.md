# Skip link and screen-reader announcements (N-069)

Status (checked against main 2026-12-04): not confirmed. No code or test with a matching name was found; read the code for the current behavior.

- A skip-to-content link is the first focusable element of the shell. It is hidden until focused, then moves focus to `main#main-content`.
- A polite live region announces each route change ("Page loaded: path").
- Bulk results already use `role=status` regions (SitesBulkEdit, toasts, bell).
- No setting: the link only shows on keyboard focus, so there is nothing to switch.
- Strings: `a11y.skip_to_content`, `a11y.page_loaded` (EN/AR).
- Tests: `components/Shell.skip.test.tsx`.

**Switch:** Settings > Screens > Interface > "On this device" > "Skip link and page announcement" (`skip_link`, on by default, per browser, the existing display-extras mechanism). Off hides the skip link and the page announcement.
