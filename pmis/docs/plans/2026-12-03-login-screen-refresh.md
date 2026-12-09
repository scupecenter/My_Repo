# Plan: the login screen on the current design (DAY1-15)

2026-12-03. Spec: `docs/specs/login-screen-refresh.md`. Contract history line 0.15.4642; no migration.

## Shape

One small render-only change in the shared signed-out shell, so every signed-out step (login, code step and any later one) gets the refresh at once:

1. `apps/web/src/styles/index.css` — after the existing `.auth-card` focus rules, add the token rules: card radius/shadow/translucency, badge radius/shadow, button radius/shadow/press, and the `.auth-panel` gradient.
2. `apps/web/src/components/AuthShell.tsx` — the split brand panel swaps `bg-accent` for `auth-panel` (one class).
3. `apps/web/src/pages/Login.tsx` — one badge span above the welcome title, reusing the already-imported `LogIn` icon.
4. `apps/web/src/pages/loginDesign.test.tsx` — new test in the existing `renderApp` + MSW pattern: badge, card class, panel class, and the flow controls (`login-identifier`, `login-submit`, `login-password-toggle`) still render.

## Guardrails

- The hard limit of the decision: no security logic. The change touches only classes, one decorative span and styles; it adds no request and removes no check.
- Every existing test id stays; the existing login, local sign-in and two-factor suites must pass unmodified (they do: 48 tests).
- No setting: the refresh is the design, not an option.
- Dark theme follows automatically because the rules read the tokens (`--card`, `--accent`, shadows), which the dark theme already overrides.

## Verification

`npx vitest run src/pages/loginDesign.test.tsx src/pages/Login.test.tsx src/pages/localSignIn.test.tsx src/pages/twoFactor.test.tsx` (48 passed) and eslint on the touched files.
