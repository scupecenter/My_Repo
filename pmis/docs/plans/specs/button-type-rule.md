# Lint rule: buttons need a type (N-016)

Decision (Ahmed, relayed 2026-11-28): add the rule and one sweep. `eslint-plugin-react` is not a dependency, so the rule is a `no-restricted-syntax` selector (`JSXOpeningElement[name.name='button']` without a `type` attribute); no new package. Sweep: every untyped button with an `onClick` gets `type="button"`; buttons without an `onClick` were read one by one (the employee id submit became `type="submit"`, popover and drawer triggers `type="button"`). Dashboard.tsx and every other file are swept; the rule has no exemptions.

Connections: no screen, setting, right, register, template or text changes; behaviour is the same except a button inside a form no longer submits it by accident. Tests: the whole web suite.
