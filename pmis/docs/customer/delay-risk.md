# Delay risk of a site

A score from 0 to 100 for each site that tells you which sites are likely to slip. It is worked out from four rules you can read and change. There is no prediction model: every point of the score is traced to a rule, a count and a number of days.

## Turn it on
Settings > Dashboard > Delay risk. The switch is off until you turn it on and save (a reason is asked, the save is audited). While it is off, nothing is computed and no column, card or notification appears.

## The four rules
| Rule | What it counts |
| --- | --- |
| Milestone near, tasks open | Open tasks planned within the window of days (or already late). |
| Repeated snags | Snags raised within the window. |
| Slow approvals | Tasks whose review or approval step has been open longer than the days. |
| Late warehouse issue | Pending warehouse issue documents older than the days. |

Each rule has: use it (on or off), the most points it can add (weight), the days, and the count that gives the full weight. A rule adds `weight x count / full-at` points, up to its weight. The score is the sum, at most 100. The colour band is set in Settings > RAG thresholds (context "Site delay risk score"): green up to 29, amber up to 59, red above by default.

## Where you see it
- Sites list: a Risk column with the colour. Hover or focus the chip to see the parts.
- Dashboard: the Delay risk card with the sites per band and the ten highest.
- Notifications: Settings > Alerts > Rules, kind "Site delay risk is high". It fires once a week for each site in the chosen band or worse.

You only see the sites your role already allows.
