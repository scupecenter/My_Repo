# Spec: similar-record warning while typing

- ui.features section `similar_warning` { enabled, min_chars }.
- Register drawer, new record only: debounced (500 ms) `useRegisterRecords` with `q`, voided records left out, 5 shown, `data-testid=reg-similar`.
- Tests: API validation and save, Settings page, drawer test typing an existing value.
