# Behaviour tests for the merged-without-tests PRs #249, #266, #287 and #459

A range check of the merged PRs #200-#499 found four merged changes whose behaviour has no server-side test. This change adds one seeded, real-DB suite per PR. No production code changes.

## #249 (0.15.89): the Procurement contractor on power / optical-fiber records

`apps/api/test/register-derive-procurement-contractor.test.ts`. Through the records list and the single-record read (the DTO field `procurement_contractor`, computed by `derive_values` of migration 0363):

- an optical-fiber record is linked to the optical-fiber-scope Procurement order of its site (the trigger `reg_hlc_link_pr` fills `data.procurement_record_id`) and shows that order's company;
- a power record, and an optical-fiber record on a site without a optical-fiber-scope order, show the latest approved current Procurement order of the same site that names a company;
- a draft order and an order of another site never contribute, even when newer.

## #266 (0.15.92): the order picker for car dispatcher and financial advances

`apps/api/test/p4c-order-options.test.ts`. `GET /registers/car_dispatcher/order-options` and `GET /registers/financial_advances/order-options`:

- list only approved, not cancelled, current Procurement orders (of the given site, or of every region the caller reads without one), with the company;
- the API gate is the caller's own module view (403 `module_forbidden` without it);
- the SQL still applies the Procurement view, so the own module alone yields an empty list;
- a bad `site_id` is a 422 `validation_failed` at `/site_id`.

## #287 (0.15.201): the optical-fiber position card

`apps/api/test/dashboard-ops-hlc-fiber.test.ts`. The `gecol_hlc.hlc` section of `GET /dashboard/ops`:

- counts the active, not cancelled fiber sites by their optical-fiber record state: in service, waiting (age buckets since the request date), installed but not in service, no record at all;
- `available: false` with nulls for a caller without the optical-fiber view;
- the `region_id` filter narrows the counts.

## #459 (0.15.156): the Arabic section names

`apps/api/test/register-section-ar.test.ts`. `GET /registers` exposes `register_sections.name_ar` as the optional field `section_ar`; a section without an Arabic name carries no `section_ar` key.
