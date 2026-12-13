# 2026-12-13 — Task due reminder migration renumbered to 9652
**Fixed**
- The task due reminder migration collided at 9629 with the PMO type setting migration of
  #3865 (created first, keeps 9629). It is now 9652; its mirror, spec, test, HANDOVER and
  code comments move together. Number 9652 was verified free on main, in the files of
  recently created open PRs and in open PR titles/bodies (9651 is reserved by #2819).
  No behaviour change; the reminder stays off by default.
