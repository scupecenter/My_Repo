# Spec: Help menu in the top bar

- A Help button (`topbar-help`) next to the bell opens a menu (`help-menu`): Guide, Keyboard shortcuts, Quick tour, What's new, and the support links an admin keeps in Settings > Login page (`support_links`, one list, no new setting).
- It only opens existing pages and dialogs: `/guide`, the shortcut list (`sham:shortcuts` event), the tour (`sham:tour` event), `/whats-new` with its dot; support links open in a new tab, label in the active language.
- No permission is read or changed; no API or contract change.
- Tests: `helpMenu.test.tsx`.
