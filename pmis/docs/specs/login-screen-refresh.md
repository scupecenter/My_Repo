# Spec: the login screen on the current design (DAY1-15)

Status: built (2026-12-03, contract 0.15.4642). Decision DAY1-15: the login screen redesigned on the current design, with the hard limit that no security logic changes.

## What changes

Render only. The signed-out screens keep every flow, control, test id and admin switch; only how they look moves onto the design tokens of `apps/web/src/styles/tokens.css`:

- **The card floats.** `.auth-card` gains the design radius (`--radius-7`), the large shadow (`--shadow-lg`) and a slight translucency with a backdrop blur, so the card reads as a surface over the calm network backdrop (0185).
- **The brand panel is graded.** The split layout's brand panel (`AuthShell`, `data-testid="auth-panel"`) moves from a flat accent fill to a quiet accent gradient (`.auth-panel`); the text colour and every panel content are unchanged.
- **A badge above the title.** The login card shows a small icon badge (`data-testid="login-badge"`, the sign-in icon, `aria-hidden`) above the welcome title; the title and subtitle texts are unchanged.
- **The button carries the base shadow** (`--shadow-base`), gains the design radius (`--radius-4`) and presses down one pixel on click; the existing hover lift is unchanged.
- Field focus rings, the announcement strip (0197), the footer, the toolbar and the code step keep their current styles.

## What does not change

- No authentication, session, lockout, code or password logic; no request, endpoint or payload changes.
- No flow changes: identifier, password, code step, change-password routing, announcement and help links work exactly as before.
- Every `data-testid` stays; the existing tests (`Login.test.tsx`, `localSignIn.test.tsx`, `twoFactor.test.tsx`) pass unmodified.
- No setting, migration, grant, role or permission; nothing to switch on or off.
- The other signed-out steps that reuse `AuthShell` (for example the code step) get the same panel and card treatment automatically, because the change is in the shared shell and the shared card class.

## Files

- `apps/web/src/styles/index.css` — the token rules for `.auth-card`, `.auth-badge`, `.auth-card .btn-accent`, `.auth-panel`.
- `apps/web/src/components/AuthShell.tsx` — the brand panel uses `auth-panel` instead of the flat `bg-accent`.
- `apps/web/src/pages/Login.tsx` — the badge above the title.
- `apps/web/src/pages/loginDesign.test.tsx` — the new render test (badge, card, panel, untouched flow controls).

Plan: `docs/plans/2026-12-03-login-screen-refresh.md`.
