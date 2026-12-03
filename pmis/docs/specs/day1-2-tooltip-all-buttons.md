# DAY1-2: a hover hint on every button

Ahmed's rule (hover hints everywhere, 2026-11-26) first covered icon-only controls. Now every button, link and tab without its own `title` gets one: its aria-label, else its visible text (cut at 120 characters, so a long or truncated label is shown in full). The hint also says the state of the button when it has one: on or off (aria-pressed), open or closed (aria-expanded), not available now (disabled), in EN and AR. A hand-written `title` and a `Tip` are never replaced. A light sweep of the page (on change) also reaches disabled buttons, which get no pointer events. Web only, no server call, no setting (a hint is not an automatic action).

Covers every page, also the sign-in, reset, invite and portal pages: `AutoHints` is mounted once at the app root, not in the Shell. Excluded: richer explanations per button remain `Tip` work.

Source (owner 2026-11-26 11:35): a small tooltip on buttons everywhere (Edit, Publish, the date) that explains the button or its state. This PR gives the name and the state to every control at once. A longer explanation for one button is a `Tip` (as #237 did for Settings); it is not generated here.
