# Every button names its type (N-016)

A `<button>` without a type submits the form around it. The web lint now fails a `<button>` that has no `type` attribute (a `no-restricted-syntax` selector in `apps/web/eslint.config.js`). Write `type="button"` for an action and `type="submit"` for the button that sends a form.

The existing buttons were swept in the same change (about 430): every button that had an `onClick` got `type="button"`; the one real form submit (the employee id form) got `type="submit"`. `src/pages/Dashboard.tsx` is excluded from the rule until the pending dashboard PRs merge; its sweep follows then.
