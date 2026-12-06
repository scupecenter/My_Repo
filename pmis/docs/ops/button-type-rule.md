# Every button names its type (N-016)

A `<button>` without a type submits the form around it. The web lint now fails a `<button>` that has no `type` attribute (a `no-restricted-syntax` selector in `apps/web/eslint.config.js`). Write `type="button"` for an action and `type="submit"` for the button that sends a form.

Every existing button was swept (about 475, Dashboard.tsx included, no exception from the rule): each was judged on its own - an action with an `onClick` got `type="button"`; the one real form submit (the employee id form) got `type="submit"`.
