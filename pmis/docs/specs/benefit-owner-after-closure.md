# Benefit owner after closure

Migration 9929, stacked on 9628 and 9925. Settings in the existing PMO system-values group, off by
default: `pmo.benefit_owner_after_closure_required` and `pmo.benefit_post_closure_review_months`
(default 24). The admin only chooses, activates and adds data.

- Bilingual register fields: owner after closure (user), closure handover date, owner accepted
  handover, post-closure review until.
- Handover and review-horizon dates cannot predate the project closure date.
- While the required setting is on, a benefit with post-closure follow-up leaves entry only with its
  owner after closure, the handover date and the owner's acceptance; the review horizon defaults to
  the closure date plus the configured months.
- `benefits_post_closure_json(site)` reports followed benefits, accepted owners, missing owners and
  open review horizons. Negative benefits and net benefit (9925) are unchanged.
