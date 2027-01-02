# PMO-11: Benefits Realization Management (BRM)

Status: built in migration 9628 (contract 0.15.9628). The whole BRM module, new: no benefit register, no dependency map and no
post-closure follow-up existed on main, and none of the studied platforms has a dedicated BRM module.

## Agreed requirements
- A benefits register: each benefit with a business owner, a baseline, a target and a realization plan.
- A benefits dependency map: which benefits depend on which projects/deliverables.
- Post-closure follow-up: realization tracked after project closure, with review dates.
- Relations, links, triggers, features and full settings. Benefits link to projects/sites and to the portfolio (the PMO-01 structure):
  the benefit consumes the project/site structure and does not rebuild it.
- The PMO type is a SETTING (Supportive / Controlling / Directive / Strategic). All features and all settings are available in every
  type; the type is never a feature gate and is never hard-coded.

## Design (migration 9628)
### 1. The registers (generic framework of 0019 — no new table, no new endpoint)
- `benefits_realization` — Benefits Realization (تحقيق المنافع), site-scoped, several per site, two approval levels. Sites are the
  projects (the schema has no projects table). Fields:
  - Benefit: `benefit_code` (required), `title` (required), `description`, `category` (BenefitCategory, required),
    `business_owner` (user, required).
  - Baseline & Target: `baseline_value`, `baseline_unit`, `baseline_date`, `target_value` (required), `target_date` (required).
  - Realization: `realization_plan`, `plan_milestones`, `review_cadence_months` (the benefit's own review cadence; empty means the
    `pmo.benefit_review_cadence_months` setting), `status` (BenefitStatus, required), `realized_value` (actual), `portfolio_code`.
  - `benefit_code` is unique per site among current, non-voided benefits (the template match key is site + benefit code), enforced by
    the row trigger with a `duplicate` field error on `/data/benefit_code`.
  - Dependency: `depends_on_benefit_id`, `deliverable_id`.
  - Closure & Follow-up: `closure_date`, `post_closure_followup` (yes/no), `last_review_date`, `next_review_date`.
  - `remark`.
- `benefit_reviews` — Benefit Realization Reviews (مراجعات تحقيق المنافع), site-scoped, several per site, two approval levels. One
  review per benefit per review date among current, non-voided reviews, enforced by the row trigger with a `duplicate` field error on
  `/data/review_date` (the template match key is site + benefit + review date): `benefit_id` (required), `review_date` (required),
  `reviewer` (user), `review_outcome` (BenefitReviewOutcome, required), `realized_value` (actual, required), `variance_note`,
  `next_review_date`, `remark`.
- Lists (Settings > Dropdown lists, admin-editable; the codes never change): BenefitCategory (Financial, Operational, Strategic,
  Compliance, Customer, Environmental), BenefitStatus (Identified, Planned, Realizing, Realized, At Risk, Not Realized, Superseded),
  BenefitReviewOutcome (On Track, At Risk, Realized, Not Realized, Deferred).
- The Matrix rows are the register definitions themselves; no cells are seeded (the convention of 0076): the admin chooses who reads,
  enters and approves; until then a level with nobody goes to the System Admins' inbox. No grant is seeded (no permission widening).
- Templates `TPL-BENEFITS-REALIZATION` (match site + benefit code) and `TPL-BENEFIT-REVIEWS` (match site + benefit + review date);
  nav catalogue keys `benefits_realization` and `benefit_reviews` (registers group); data reset parts anchored on the
  tools_equipment row (the 8260 pattern).

### 2. The dependency map (declared links, 0409)
- `benefits_realization.depends_on_benefit_id` → `benefits_realization` (a benefit depends on another benefit; any site).
- `benefits_realization.deliverable_id` → `deliverables`, same site (the deliverable the benefit is realized through).
- `benefit_reviews.benefit_id` → `benefits_realization`, same site (the review belongs to its benefit).
- The links show in the Related records panel, get the generic picker and the orphan report without new code, and appear as edges in
  the site relations map (0859) with no change. `enforce` stays false by the 0409 convention (switched on in Settings > Register
  links after the orphan check); the row triggers check existence and same-site on entry meanwhile.
- The portfolio link is a text code (`benefits_realization.portfolio_code`, 1–32 letters, digits, `-` or `_`): the portfolio structure
  does not exist on main yet, so the benefit carries the portfolio code and resolves it when the portfolio lands. Nothing is rebuilt.

### 3. Triggers
- Row triggers (the 0326 deliverables pattern), entry only, unchanged values never re-checked:
  - `benefits_realization_rules()`: target date follows the baseline date; next review date follows the last one; the benefit code is
    unique per site among current, non-voided benefits; baseline, target and realized values are never negative; the portfolio code
    shape; the depended-on benefit exists, is not itself, and does not close a dependency cycle (the chain of current benefits is
    walked, so A → B → A and longer loops are refused with `link_cycle`); the deliverable exists and belongs to the same site
    (`link_not_found` / `link_other_site`); closure coherence — the closure date follows the baseline date, and with post-closure
    follow-up on, the last and next review dates follow the closure date and the next review falls within one review cadence of the
    closure or the last review, and the benefit needs its closure date and its next review date before it leaves entry (in entry the
    follow-up may be planned before the project closes). The target date has no order against the closure date: a benefit is commonly
    realized after the project closes, so neither order is imposed. The plan settings below are read here.
  - `benefit_reviews_rules()`: realized value never negative; next review date follows the review date; one review per benefit per
    review date among current, non-voided reviews; a review does not predate the closure date of its benefit when the benefit carries
    one; the reviewed benefit exists and belongs to the same site.
- Link trigger (0629, opt-in, off by default, never writes a record — it only proposes): seeded by this migration, disabled
  (`enabled = false`): register `benefit_reviews`, field `benefit_id`, source field `next_review_date`, target field
  `next_review_date`. The 0629 schema permits the seed — the foreign key points at the declared `register_links` row and `enabled`
  defaults to false — so the trigger is present in Settings > Link triggers from the start and an admin only enables it. An approved
  review then proposes the benefit's next review date, and an entry holder applies it as a new version through the normal approval
  chain.

### 4. Settings — the PMO type
- PMO type: consumer only — #3865 (9629) is the sole seed/write/enum owner; BRM exposes no type copy. The
  default is the value in force before, so nothing changes until an admin saves. Edited in Settings > Data > System values
  (System Admin or a delegate of `admin.settings` edit for all regions, reason, If-Match, audit `system_values_update`).
- The guarded writer `admin_save_system_values` gains the `enum` kind (the value must be one of the listed values); the catalogue is
  patched in place from its own live body (the 8860 pattern). The API body schema and the OpenAPI contract accept a string value;
  the web screen renders an `enum` kind as a select.
- Nothing is gated by the type: the setting only records how the PMO works.
- The same `pmo` group carries the two consumed BRM plan settings, read by `benefits_realization_rules()` from the settings table on
  every entry save, so a saved value is the value that applies:
  - `pmo.benefit_review_cadence_months` (kind `int`, 1–36, default 3): the default review cadence. A benefit's own
    `review_cadence_months` overrides it; a post-closure next review date falls within one cadence of the closure date or the last
    review date. Together with `plan_milestones` this is the structured plan: the plan text, its milestones, and the cadence at which
    realization is reviewed — no parallel subsystem, the generic register and the system-values settings carry it.
  - `pmo.benefit_plan_required` (kind `bool`, default false, off): when an admin switches it on, a benefit leaves entry only with its
    `realization_plan` and its `plan_milestones` filled. Off by default, so nothing changes until it is switched on.

### 5. Permissions, nav, API
- Permission modules `benefits_realization` and `benefit_reviews` (OPERATIONAL actions) in `permissions/catalogue.ts`; the web nav
  entries point at the generic register routes `/registers/benefits_realization` and `/registers/benefit_reviews`. No new endpoint:
  the generic register doors serve both registers, and the generic `GET /settings/system-values/{group}` serves the `pmo` group.
- Contract 0.15.9628: `SystemValuesInput` values accept a string; `SystemValueItem` gains kind `enum` and the listed `values`.

## Rules
- Additive migration only; nothing deleted; no permission widening; EN/AR; API + web tests (`benefits-realization.test.ts`,
  the `pmo` case in `SystemValues.test.tsx`); openapi history entry; Arabic changelog fragment. CHANGELOG.md and HANDOVER.md untouched.
- Numbers re-scanned against main + open PRs right before the push (migration 9628, contract 0.15.9628).

## Open flags for the owner
- Portfolio resolution: when the portfolio structure lands, `portfolio_code` resolves against it (a declared link then replaces the
  text code). Until then it is a code the admin types.
- Link enforcement: the three declared links run with `enforce` false; switch them on in Settings > Register links after the orphan
  check (`register_link_orphans()`).
- The `next_review_date` link trigger is seeded off; enabling it is the admin's call in Settings > Link triggers.


One benefits model (P0): `benefits_realization` / `benefit_reviews` in this carrier are the survivor. The PMO foundation (#3913) keeps only the benefit-to-goal link, checks benefit existence against this register (`register_records`, current, non-voided), reads reviews through an adapter over `benefit_reviews`, and writes no parallel review table. `portfolio_code` names a portfolio of the one portfolio model (`pmo_portfolios`, #3913).

## Business case, value economics, leakage and PIR (11624, completed 2026-12-14)

One unified business case per investment in `pmo_business_cases` (no new table): options including
do-nothing with dated cash flows, a recommendation, risks, rationale, benefit lines with leakage
causes, portfolio code, go-live date and the PIR record. Stored guarded settings `pmo.business_case`
(off by default; admin save with reason, If-Match and audit; never taken from a case request) carry
the PIR clock, leakage warning threshold, completeness requirements and the economics rates
(discount, hurdle, cost-of-delay months, optional hurdle gate on approval).

- Doors (SECURITY DEFINER, owner pmis_definer): `pmo_business_case_settings_json`,
  `admin_set_pmo_business_case_settings`, `pmo_business_cases_list`, `pmo_business_case_get`,
  `pmo_business_case_save`, `pmo_business_case_decide` (submit/approve/reject/pir_close;
  completeness enforced in the database on submit/approve; the approver is never the creator;
  PIR closure needs lessons and a benefits verdict; every write audited) and
  `pmo_benefits_leakage_register` (real register target vs realized per portfolio).
- Economics are judged by the one rules module `pmo-benefits/business-case.rules.ts` from the
  stored settings only: ROI, NPV, IRR, simple and discounted payback, cost of delay, hurdle verdict,
  options ranked by NPV with the recommendation named, never silently changed.
- API: `GET`/`PUT /settings/pmo-business-case`, `GET`/`POST /pmo-business-cases`,
  `GET /pmo-business-cases/leakage-register`, `GET`/`PUT /pmo-business-cases/{id}`,
  `POST /pmo-business-cases/{id}/decide`. Reads need `admin.settings` or `benefits_realization`
  view; writes are System Admin with step-up, reason and If-Match. No new permission key or grant.
- Web: the business-case panel in its place on the benefits portfolio page (`/pmo/benefits`),
  Arabic/English, settings and typed case fields, server verdicts only.
- Tests: rules economics in `pmo-business-case.test.ts`; full API flow in
  `pmo-business-case-api.test.ts` (off by default, settings gate, economics/leakage/PIR,
  self-approval refused, incomplete submit refused).

## Sustainability and ethics on the business case (PMI/PRINCE2 wave 2026-12-14)

Anchors PLC-058..060 (typed fields, conditional requirement, evidence),
PLC-069 (tolerance), PLC-088 (one state, escalation only) and PLC-139
(indicators without mixing versions); benefits/closure side of topic 3
stays with the owner-after-closure, negative-benefits and PIR slices
above — nothing rebuilt. Sustainability and ethics were absent from the
codebase and the Master, so they land here, on the one business case:

- `sustainability_metrics` (key, value, unit, source, decision, optional
  baseline/target): a number without its unit, its source and the
  decision it informs is refused in the rules module and in the SQL save
  door; duplicates are named. No figure is invented by the system.
- `ethics_review` (status, reviewer, conflicts declared, decision):
  cleared needs all three; blocked stops submit/approve.
- Settings `require_sustainability` / `require_ethics_review` in the
  stored `pmo.business_case` setting, off by default; completeness
  (`pmo_business_case_errors`) and the approve door enforce the same
  verdict the surface, reports and Ask/AI read as `sustainability`.
- Relations: project/portfolio on the case, benefits register leakage,
  PIR closure verdict; permissions, step-up, If-Match and audit are the
  existing business-case doors. Mobile reads the same verdict field.
- Surface: the business-case panel carries both settings toggles beside
  enabled/discount/hurdle (reason-gated, audited, off by default) and the
  case form carries the metric fields (key, value, unit, baseline, target
  threshold, source, gate decision) and ethics fields (status, reviewer,
  conflicts declared, decision); an untouched section sends nothing. Each
  case shows the server verdict (sourced count, ethics status, named gate
  errors) and its sourced metric lines. Contract: `PmoSustainabilityMetric`,
  `PmoEthicsReview`, `PmoSustainabilityVerdict` on the existing settings,
  input and case schemas; no new path or permission key. Acceptance: bare
  number refused, blocked ethics stops approval, toggles persist through
  the guarded settings door, form payload unit-tested.
