# White-label font and default theme; executive and operational surfaces (migration 12612)

Settings > Client Setup > Branding now carries the whole client fingerprint from the settings screen alone:
logo, client name, primary and accent colours, the client font (`default`, `arabic_first`, `system`, `serif` —
curated stacks shipped with the product, no external font is fetched), the client default theme (`user`,
`light`, `dark`, `system` — the theme a person with no choice of their own starts in; an explicit personal
choice always wins), the surfaces it shows on, and a reset-to-default that returns to the built-in look through
the same audited save. Saving needs a System Admin or an all-regions delegate of `settings` edit, a reason, a
step-up and If-Match, and writes the `client_branding_update` audit row; activation needs no extra code. The
primary colour rides the semantic accent tokens of the owned design system (Radix primitives, Tailwind
utilities, semantic tokens; no Carbon or Material component library), and the status colours never change.

The same token set now carries two surface characters, chosen by route: executive (Dashboard and Reports —
soft corners, light shadows, roomy rows) and operational (Registers and Settings — high density, fine
borders, tight corners, flat cards). A unified visual check
(`apps/web/e2e/whitelabel-visual.spec.ts`) covers Arabic RTL and English LTR, dark and light, phone and
desktop, on the Dashboard, a register and the branding settings, asserting direction, theme, surface tokens
and no sideways scroll, with a screenshot per screen. Contract 0.15.12612.
