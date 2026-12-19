# Spec: per-field hint text

- ui.features section `field_hints` { enabled, items: { "register.column": { en, ar } } }, validated in `ui_features_validate` (key shape, at most 1000, 300 characters).
- Register drawer form: `fieldHint()` text under the input, `data-testid=reg-hint-<code>`.
- Settings > Interface: editor (register, field, EN, AR, add, remove with tip and aria-label).
- Tests: API validation and save, Settings page, `fieldHint` unit tests.
