# Changed from default marker and reset (N-052)

Shared component `components/SettingMark.tsx` (value, default, onReset, Tip and aria-label on the reset icon button, EN/AR keys `setmark.*`). Compared by JSON equality against the seed default. No server change: reset never saves. Adopted on InterfaceSettings now; other tabs follow by one line each. Test: `SettingMark.test.tsx`.
