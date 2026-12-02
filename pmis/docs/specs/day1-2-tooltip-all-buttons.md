# DAY1-2: a hover hint on every button

Ahmed's rule (hover hints everywhere, 2026-11-26) first covered icon-only controls. Now every button, link and tab without its own `title` gets one: its aria-label, else its visible text (cut at 120 characters, so a long or truncated label is shown in full). A hand-written `title` and a `Tip` are never replaced. A light sweep of the page (on change) also reaches disabled buttons, which get no pointer events. Web only, no server call, no setting (a hint is not an automatic action).

Excluded: pre-sign-in pages (the Shell is not mounted there); richer explanations per button remain `Tip` work.
