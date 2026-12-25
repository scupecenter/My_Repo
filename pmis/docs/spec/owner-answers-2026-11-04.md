# Workspace — Review of the questions and proposed answers

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

> **Status (2026-11-04): approved by the product owner as decisions.** The owner confirmed in the session that every answer below is an owner decision (the preface's "advisory" wording is superseded). Where an answer depends on data not yet provided, the current default stays until the data arrives. Implementation plan: `docs/plans/2026-11-04-owner-answers-gap.md`.


Review date: 2026-11-03 — all 108 questions were answered, keeping their numbers, order and original texts, with the answer added under **Answer:**.

## Scope and status of these answers

These are proposed advisory answers to prepare the decisions and implementation, based on the attached questions and the context of the previous agreements for the Workspace project; they are not a claim that the owner has approved every new choice. The name Project as it appears in the file is kept, without assuming the project is renamed to GSDM.

No copies of owner-answers-2026-11-04.md, the Blueprint, rules.md, the Master or the repository were attached here; the implementation descriptions and migration numbers in the questions were therefore treated as information from the file, and the code, formulas and build state were not actually verified. References to other files/sections are kept as they appeared and are not sources examined in this review. The answer to a question takes precedence over the Proposed default if it amends it; the words "temporary" and "trial" do not mean a final operational value has been approved.

The guidance rests on one source for each field, separating CW from TE and Grid Power from Optical Fiber, counting working days excluding Friday, Saturday and approved holidays, and treating HOTO as the end of operational handover while final closure is followed up. The Master comparison is used to explain differences, and inherited errors do not become permanent rules merely to achieve a match.

This review amends the answers file only; it implements no change to the system, roles, data or current rules. External inputs are still needed before some settings are fixed: the approved SLA duration for Optical Fiber, the approved holiday calendar, the definition of the six health-index factors, the undecided type lists, the names of the operations officers and keys, and the decision on the Pipeline's final form after preview.

---

## Earlier open questions (P0 spec, phase 4)

### Q1

**The Master upload has no `_tpl` sheet.** owner-answers-2026-11-04.md rejects uploads without an embedded ID. The live Master file contains no `_tpl` sheet, but must be uploadable during migration.

**Proposed default / question:** Workspace issues a "Master template" by adding `_tpl` (TPL-MASTER, version) to the user's copy once. Until then, an admin-only "legacy Master import" path accepts it, identified by sheet names and headers, and writes every use to the System Log.

**Answer:** Proposed: keep two clear paths: a legacy Master import with admin permission, and Workspace-issued templates carrying `_tpl` with the template ID and version. The old operational file is not rejected merely because the sheet is missing, and the sheet is not added to the original without a saved copy. Structure checking and a preview of differences are required before applying, and the source, fingerprint and result of each import are recorded; the mere presence of `_tpl` does not prove the content is correct.


### Q2

**D-1 start where RFI is N/A.** owner-answers-2026-11-04.md measures D-1 from the Site RFI date. Hot / Cold Swap and sites with no CW, Grid Power or Optical Fiber have no Site RFI (BP §03). BP §06 says D-1 is not measured for Swap.

**Proposed default / question:** D-1 starts from MS4. Where RFI is N/A, it starts from MS1 (the base date of gate CA). D-1 is not measured for Hot / Cold Swap. The Master SLA sheet (column Y, which starts from Site Release) needs the same fix for the Master comparison.

**Answer:** Proposed: D-1 starts from MS4 when RFI is required, and from MS1, as the base date of CA, when RFI is not applicable. D-1 is not measured for the Hot Swap and Cold Swap scenarios. The rule is unified in Workspace and the comparison Master copy through a documented change; a missing date remains a data gap and is not replaced with today's date. All durations are in working days, and the same day = 0.


### Q3

**RFI for Swap sites.** BP §03 and the SLA sheet say RFI is N/A for Hot / Cold Swap. Site Calc F and Master BQ decide RFI from the flags AA:AD only.

**Proposed default / question:** Follow the Master formula (flags), so the Master comparison matches. Add an alert when a Hot / Cold Swap site has any of AA:AD = Yes.

**Answer:** Proposed: do not make a possible Master error a permanent operational rule. RFI is not applicable for Hot/Cold Swap per the scenario; a conflict with the scope flags stops scope approval until it is reviewed. The result of the old Master formula may be shown in a separate comparison with the difference explained, without using it to approve gates. If work requiring RFI is proven, a documented scope exception is approved through Change Control.


### Q4

**The holidays table is empty.** Setting "Public Holidays" (F:G) has no rows, so every SLA currently ignores holidays.

**Proposed default / question:** The admin enters the Libyan public holidays for 2026–2027 before go-live. Until then SLA counts Fri / Sat only, and a banner warns "holiday table empty".

**Answer:** Proposed: enter the Libyan holiday calendar from an approved source and review it before the pilot, with Friday and Saturday as the weekend. We do not invent 2026–2027 dates; holidays not yet announced stay pending review. Until it is complete, a warning shows that results exclude weekend days only; a calendar change has a version and effective date and does not silently rewrite historical results.


### Q5

**Document step codes differ.** owner-answers-2026-11-04.md seeds "B4 STA / ST report", but in the blueprint step table B4 is the CW survey and B5 is STA / ST. owner-answers-2026-11-04.md seeds "B9 MOS proof" only, but B8 (tower MOS) has the same evidence.

**Proposed default / question:** Attach the STA / ST report to step B5 and the MOS proof to both B8 and B9. Confirm both.

**Answer:** Proposed: link the STA/ST report to step B5, and MOS proof to both B8 and B9 where they apply. B4 keeps its own survey documents. References are corrected in the specification, templates and Document Library together, and reusing the same document is allowed if it genuinely covers both steps, without uploading duplicate copies.


### Q6

**Warehouse need for IP Router Only sites.** D72 applies a fixed need to every TE site: Router 1, Cabinet 1, Battery 2, LPU 2, plus sectors. An IP Router Only site (AF = Yes) probably needs only the router, so its TE Dispatch Complete would never be reached.

**Proposed default / question:** When AF = Yes and AE = N/A, the need is Router = 1 and every other unit = 0, as a configurable rule per scenario. Confirm before the WH build.

**Answer:** Proposed: when AF = Yes and AE = N/A, the base need is Router = 1 and the other units = 0, as a configurable scenario rule. Accessories are added only from an approved BOQ/site configuration, and Cabinet/Battery/LPU are not imposed on Router Only automatically. Dispatch completion is compared with the site's approved requirement, with any conflict in the scope flags handled before approval.


### Q7

**Delay that no period covers.** BP §14 attributes the days above SLA to the executor (R). BP §09 says days not attributed are charged to no one.

**Proposed default / question:** Show these days on the default party (R), tagged "default (R)" and kept separate from approved attributions. The contractor scorecard counts approved attributions only (BP §06).

**Answer:** Proposed: uncovered days are shown as "unattributed delay", and party R appears only as a suggested responsibility, not as an approved attribution. These days stay within the project's total delay and do not enter contractor evaluation or penalties until the attribution is approved. Counting the same day twice is prevented, and the share of approved and unattributed days is shown clearly.


### Q8

**Role list mismatch.** Setting StaffRole (15 values, for example "Team Lead (Grid Power)", "Team Lead (Fiber)", "CW Engineer") does not match the 6 main roles and 9 sub-roles in owner-answers-2026-11-04.md.

**Proposed default / question:** Workspace uses the owner-answers-2026-11-04.md roles. Import maps the Master values (Team Lead (CW) → CW Team Lead, CW Engineer / Site Engineer → Site Engineers (CW), Team Lead (Grid Power) → Grid Power Team, and so on). The mapping table is editable and approved by the owner.

**Answer:** Proposed: adopt the stable Workspace role codes, with an editable, reviewable conversion table for Master values. Actual permissions are not granted merely because an imported job title matches; the responsible person reviews the role, region and scope. A generic Site Engineer is not converted to CW automatically if the specialisation is unknown; ambiguous values appear as import exceptions. Grid Power and Fiber functions stay represented without being lost in the conversion.


### Q9

**Gate date vs extra conditions.** owner-answers-2026-11-04.md says the gate date equals the previous milestone date. The Master gates AX, CA and CV take the latest of that date, the Access / PTW permit dates and the Commissioning Power Safe Date, and stay blank while a Stop Work is active.

**Proposed default / question:** Follow the Master formulas (rules.md §2.2). The owner-answers-2026-11-04.md wording covers the base case. An ADR records the refinement.

**Answer:** Proposed: the gate date is the latest date among the previous milestone and all required, applicable safety and permit conditions. With a missing condition or an active Stop Work the gate is blocked, and its previous opening date is kept in the record instead of being erased. Withdrawing an approval re-evaluates later gates without deleting their historical achievements; the specification and ADR are updated with this rule.


### Q10

**Region names.** The Master stores "Tripoli Area", "Middle Area" and so on. owner-answers-2026-11-04.md uses "Tripoli", "Middle" and so on.

**Proposed default / question:** Store a region code with an English and an Arabic label. Import maps "X Area" → X.

**Answer:** Proposed: store a stable region code with EN/AR labels, and an aliases table for import and export. Old values, such as Tripoli Area, convert to the matching code through the table, not by stripping the word Area from arbitrary text. Unknown values require handling, and changing a label does not change record links or region permissions.


### Q11

**Several issues per site vs the Master.** The Master holds one issue per site (GA:GE). Workspace allows several. For the Master-format export, which issue goes into GA:GE?

**Proposed default / question:** Export the oldest open issue, or the latest closed one when none is open, and append "+N more" in Remark.

**Answer:** Proposed: for Master compatibility only, export the oldest open issue; when none is open, the latest closed one. The phrase +N more is added in Remark without replacing the original text, and a separate full export of the issues is attached. The Workspace interface also shows critical issues first, so the export rule does not hide what matters operationally; the date tie-break rule is documented by record ID.


### Q12

**Meetings register has no source.** owner-answers-2026-11-04.md lists Meetings, but it has no Master sheet and no blueprint fields.

**Proposed default / question:** Minimal fields: date, title, type, attendees, sites, minutes file, and action items (owner, due date, status). Owner to confirm.

**Answer:** Proposed: a meetings register including date, title, type, organiser, attendees, linked sites/project, and attached minutes. Follow-up actions are structured items, each with an owner, due date, status, closing date and a link to the task if any. Date and title are mandatory; a meeting may be general with no site, and notes do not turn into tasks automatically without a clear action.


### Q13

**B-6 is always 0 for analysis sites.** The Master has a single submission date (AR) for both the analysis report and the layout. B-6 therefore runs AR → AR when an analysis exists (D47).

**Proposed default / question:** Keep the Master behaviour for the comparison. Propose a separate Layout Submitted Date after the Master is retired.

**Answer:** Proposed: keep the AR → AR behaviour in the Master compatibility measure only, tagged "inherited value that does not measure an actual cycle". Workspace starts with a separate Layout Submitted Date field when the new rule is activated, without filling it by guesswork from the other date. The comparison shows the difference, and past indicators keep the rule version they were calculated with; fixing the model does not wait for the Master to retire completely.


### Q14

**SLA step count.** D64 says 44 steps, but SLA sheet columns D:AV hold 45 step columns (B-10a and B-10b are separate).

**Proposed default / question:** Treat the 45 columns as the source of truth. 44 counts B-10 as one step.

**Answer:** Proposed: adopt 45 SLA measurement columns in the current version, noting that 44 is the count when B-10a and B-10b are combined. The number of active steps per site is not inferred from this figure, but from the scenario and scope. A reference code table matching SLA columns to current tasks is required, because splitting/merging tasks may change the presentation without changing the original measurements.


### Q15

**Swap sites and stage 1 (A1, A3).** Expansion drops A1 and A3 (owner-answers-2026-11-04.md). Nothing says whether Hot / Cold Swap sites, which are existing sites, need a search, a SAR and an acquisition.

**Proposed default / question:** A1 and A3 apply by default, and a scenario template setting can mark them N/A. Confirm.

**Answer:** Proposed: in Hot/Cold Swap on the same site, A1 and A3 are not applicable by default if there is no need for a search or new acquisition. Access-right review, work approval and permits remain required where they apply. If there is an alternative site or a new contract/acquisition, the relevant steps are activated through the scenario template or an approved scope exception; they are not marked complete fictitiously.


### Q16

**Health index and Final Closure KPI formulas.** These are new Workspace features with no source formula (rules.md §6.1, §9).

**Proposed default / question:** Equal weights across the 6 factors. The % closed base is HOTO-achieved sites. FAC age is counted from DLP End. The owner reviews all three before P1.

**Answer:** Proposed: equal weights for the six factors as a trial model only, documenting each factor's definition and how it converts to 0–100; these definitions are not given here, so we do not invent them. A non-applicable factor is excluded and the rest rebalanced, while missing data shows as a coverage gap. Final Closure % = finally closed sites out of sites that achieved HOTO as of the report date; FAC overdue starts after DLP End where FAC applies. The indicators stay trial until the formulas are reviewed, and HOTO is the primary end of operational handover.


### Q17

**TE PAC e-signature.** BP §05 says TE PAC is e-signed by the project team. owner-answers-2026-11-04.md says acceptance documents are filled, signed, scanned and uploaded.

**Proposed default / question:** Scanned upload only (owner-answers-2026-11-04.md). E-signature is deferred.

**Answer:** Proposed: adopt uploading the signed, scanned TE PAC copy at the current stage, with the document number, version and approval permissions. L2 approval inside the system is not called an electronic signature on the document. Electronic signature is a later feature with its own specification, without preventing its future development.


### Q18

**Assignment overlaps and level order.** owner-answers-2026-11-04.md now makes role assignment many-to-many with validity dates. It does not say whether two rows of the same role with overlapping dates may exist, or whether a higher permission level includes the lower ones.

**Proposed default / question:** One active row per user and role at a time; a bulk assign skips existing rows. The levels are ordered view < entry < review < approve < admin, and each includes the lower ones (AU-10, AU-11, MX-02b).

**Answer:** Proposed: prevent duplicate or overlapping assignment for the same user, role, scope and region, while allowing independent assignments for different regions/scopes. Bulk assignment skips matches and shows conflicts. Work levels escalate within the defined permission, but approve does not grant admin, export or delete automatically, and does not cancel the ban on a person approving their own entry. Role permissions are separated from the current L1/L2 levels and from the old three-level path history.


### Q103

**Typed effects of the registers enabled in 0025 / 0027.** The registers run on the generic framework, so an approved record stays in `register_records` (like Dismantle). The typed tables and the calculation readers are not fed: Change Control to `change_requests` (the suspension shift of the gates reads it), Acquisition (selected candidate, A3, Master T) and RF & Design (Master C:Q, the `SiteIDs` list), Quality snags (the PAC / FAC block, Q58), Readiness (G6, MS9, Z1), As-Built (Master BU and EF, Q68 / Q99), Issues and Risks (health index). Only two effects are built: Contractors to `external_parties` / `external_teams` (Procurement picks them) and the approver fields of Q45.

**Proposed default / question:** Keep the approved data in the register and feed the calculation layer register by register in follow-up work; until then the calc layer reads what it read before. The owner orders the follow-ups (suggested: Change Control, then Quality, then Acquisition and RF & Design).

**Answer:** Proposed: a register is not functionally complete if its approval does not reach the relevant calculations and gates. Processing order: Change Control and Quality, then RF & Design/Acquisition, then Readiness and As-Built, then Issues/Risks, with all completed before operational acceptance of the dependent functions. Linking is from the approved source, re-runnable without duplication, and handles withdrawal and cancellation. Temporarily, unlinked functions show as unavailable/incomplete data, not as zero or a correct achievement.


### Q104

**Values of the lists the spec names but does not fix** (CompanyType, CoStatus, TeamType, TeamSpecialization, TeamStatus, Severity, QIResult, Activity, IssueStatus, RiskCat, ScopeCWTE, RiskResponse, RiskStatus, Trend, EHSCheck, ReviewStatus, SiteType, TowerOwner, TowerType, Ownership, TestPit, WLVendor and the other vendor and type lists of As-Built). Also the Arabic labels of the new fields.

**Proposed default / question:** Free text (a list with no options accepts any text, as Q95) until the owner fixes the values in `register_fields.options`; Arabic labels are empty until reviewed. The spec's closed lists are enforced (Stage, Point Type, Change Type / Scope, Candidate, Selected, MW LOS Check, Existing / New, RT / GF, Scenario, Warehouse Status / Condition / Reason).

**Answer:** Proposed: do not adopt free text as a permanent solution for lists that control calculations or permissions. Lists are managed with stable codes, EN/AR labels, and deactivation instead of deleting used values; existing values are migrated without loss. The agreed values: team specialisations Tower RT / Tower GF / Adaption / TE / Dismantle / Grid Power / Fiber / Survey, employees Active/Inactive, and execution statuses Done/Pending/N/A; these statuses are not imposed on IssueStatus or RiskStatus. For the other lists a separate draft is prepared for review; non-critical fields may use Other with a description temporarily, and critical ones block approval until their setup is complete. Translation is reviewed later with English remaining the base.


### Q105

**Warehouse stock model and movement rules (migration 0026).** The spec gives the document table but not the stock rules: one store or several, whether a return may exceed what the site holds, what a serial status is called, whether an adjustment may lower a serial-tracked item.

**Proposed default / question:** ASSUMPTIONS: one central store; stock is derived from posted and pending lines (never stored twice); a pending DN or negative ADJ reserves its quantity (`available` = on hand minus reserved); an RN cannot return more than the site holds (posted DN minus posted RN minus pending RN, `insufficient_stock` / `insufficient_on_site`); a serial-tracked item cannot be adjusted down; serial statuses `In Stock`, `Dispatched`, `Returned` (a Good return goes back to `In Stock`); PL, OPEN and ADJ have no site (`site_optional_types`); Qty Approved on a DN is not below the dispatched quantity; the dispatched quantity per site also lives in `warehouse_site_qty.dispatched`.

**Answer:** Proposed: operation starts with one central warehouse, with the ability to add warehouses later. Actual stock is calculated from posted movements only; pending DN and negative ADJ reserve the available quantity without changing on-hand, and the reservation is released on cancellation. RN does not exceed the site balance after returns and reservations; a good return goes back to stock, and damaged goods are isolated. Serialised-item adjustment requires specifying the numbers, a reason and approval, and may be disabled initially instead of a blind quantity adjustment; if a dispatched table remains, it is a derived projection that can be rebuilt. Direct CW at the site is not bound to the TE warehouse cycle, and PL/OPEN/ADJ are not imposed on a fictitious site.


### Q106

**Document numbers and the form link of DN / RN.** Doc No. is typed and unique; owner-answers-2026-11-04.md numbers the generated forms (`DN-CW-TR-2026-0001`, configurable sequence). The forms module that generates the numbered PDF is not built, so `wh_movements.form_id` is empty.

**Proposed default / question:** Doc No. is entered by the user (Duplicate Doc No. answers 409). When the forms module is built it fills Doc No. from the numbering sequence and sets `form_id`; the signed scan is uploaded into the document slot of the register record.

**Answer:** Proposed: automatic numbering is a service independent of PDF generation, preferably enabled for new movements from the start. Temporarily, a unique manual number is accepted, with duplication prevented and the number fixed after posting; old document numbers are kept as they are. When forms are built, `form_id` is linked without renumbering an existing movement, and the signed copy is stored in a unified document placement. We do not invent a form or signature to fill an empty slot.


### Q107

**Item codes and need quantities of the seeded Warehouse items.** The Master WH sheet has item codes for 11 of the 21 TE items and none for the 28 CW items, and the Need Unit row has no quantities.

**Proposed default / question:** CW items are `CW-01` to `CW-28` (the numbering of the DN / RN forms); the TE items without a code get a generated one (`SFP-SM-10G-10KM`, `ERKA-2X2-5`, `ERKA-4X0-75`, `FIBER-OUTDOOR`, `TELECOM-BRACKET`, `FIBER-CLAMP-4L8R`); need quantities follow D58 / D72 where stated (LPU Kit 2, Router 1, Cabinet 1, Battery 2) and are 1 per need unit otherwise. The admin edits all of it (items are data).

**Answer:** Proposed: keep the original codes, and use CW-01…CW-28 and other generated codes as temporary internal codes after checking uniqueness, not as confirmed manufacturer numbers. The values LPU=2, Router=1, Cabinet=1 and Battery=2 apply only to the applicable scenario and approved BOQ, with the Q6 exception. We do not adopt 1 automatically for every unknown item; an undefined need stays Pending Configuration until reviewed, so false dispatch completion is not generated. Rules change by version without changing historical movements.


### Q108

**As-Built items (migration 0027).** owner-answers-2026-11-04.md makes the CW quantities and the TE configuration items an editable list; the spec lists the TE columns as fixed fields. Who may edit the list is not a separate permission.

**Proposed default / question:** The 31 CW quantities (Master D:AH) and six TE quantity items (Sector Qty, MW Antenna Qty, Router Qty, Battery Qty, Patch Cord 1 / 2 Qty) are items; the other TE columns (vendors, types, heights, power data) are fixed fields. Each item is the number field `q_<code>` and keeps its Master column; it is linked to a Warehouse code by the WH "As-Built Item" row (Q74; Concrete and Manhole have none). Edited by the System Admin or a delegate of `fields.edit` (no new permission module). Antenna, router and patch-cord types should be Warehouse items (spec 3.14): they are free-text lists for now. Patch cord quantities use the unit `qty`. Master BU / EF projection: Q103.

**Answer:** Proposed: keep the 31 CW quantities and the six TE quantities as a manageable item catalogue, and the rest of the configuration data as structured fields, keeping the Master column mapping. Quantities are integers or decimals according to the item's unit; lengths and concrete are not necessarily integers, and RF Height stays text as agreed. They are managed by the System Admin or a `fields.edit` delegate, with versioning and template impact, and used items are deactivated instead of deleted. Items and their types link to the Warehouse catalogue where applicable, without imposing a warehouse on direct CW items; BU/EF per Q113.


### Q109

**Quality rules where the spec contradicts itself.** "A Snag needs a Severity" and "a blank severity counts as Blocking" cannot both hold; the Record ID is not checked for uniqueness in the Master; the fix photos (EXIF rule) and the closure of a snag by the QC photo approval need the document module.

**Proposed default / question:** A snag needs a severity before it is submitted; the Record ID is unique; Q45 fills Approved / Released By and N/A Approved By at the final approval. The QC photo flow and the "snag blocks PAC / FAC" link are follow-ups (Q103).

**Answer:** Proposed: Severity is mandatory before submitting a new snag, and the record ID is unique. In old data only, an empty Severity is treated conservatively as blocking, with a warning to complete it. The actual approver is recorded automatically; closing a snag requires the QC path and the necessary evidence, and blocking defects prevent PAC/FAC approval according to their scope. This prevention is not presented as an active function before the linking referred to in Q103 and Q234 is completed.


### Q110

**Contractors: the party type, the status words and the link of a team.** The Master's CompanyType and the contract `ExternalPartyType` are different lists, and a team points to its company by name.

**Proposed default / question:** A company becomes an external party; the type is the normalized Company Type when it is one of `cw_contractor`, `te_vendor`, `grid_power`, `optical_fiber`, `supplier`, `landlord`, else `other`; a status of inactive, terminated, expired or closed makes it inactive; a team is linked to the company of the same name (the company must exist, DQ21) and is an external team with the same id as its record.

**Answer:** Proposed: one External Party entity per party, with an explicit conversion of its types to the stated codes; an unknown one becomes other with a review warning. Teams link by party ID, and the name is used only at import; duplicate or ambiguous names are not linked automatically. A party's status is separate from the validity of its contracts: one contract expiring does not deactivate a party with another active contract, and the contract matching the scope and date determines assignment eligibility. The record keeps the original references and the conversion trail.


### Q111

**Meetings: attendees, linked sites, minutes file and action items.** The generic framework has no multi-user, multi-site, file or child-list field type (Q12 default).

**Proposed default / question:** Attendees and linked sites are text lists (names, site codes), the minutes are a reference text and the action items a free text, with Date and Title required. The structured version (action items with owner, due date, status; the minutes file in the document slots) needs those field types and the document module.

**Answer:** Proposed: free texts are a transition solution only, with it made clear they are not structurally traceable. The final requirement is attendees and sites with multiple links, attached minutes even for general meetings, and independent actions with owner, due date and status per Q12 and Q228. We do not treat a textual file reference as an actual upload, and we do not recreate actions when converting old text; explicit conversion and review are required.


### Q112

**Template and export for the new registers and items.** The Templates and Export services are not built in the API, so "new items appear in approved templates and the Master-format export" is data-ready only.

**Proposed default / question:** Items and fields carry what those services need (code, labels, section, Master column, in_list); the template version bump on a field or item change is done when the Templates module reads them.

**Answer:** Proposed: completing the code, label, section and linking data is a necessary step, but it does not mean templates and export are complete. Every material change to the import structure issues a new template when the setting is published, with accepted versions defined and old templates converted. Issuing a template, filling it, importing it, then exporting it in a meaning-preserving way must be tested; we do not postpone the version number to the service's first random read.


### Q113

**BU and EF after the move to As-Built (write-through, migration 0029).** BU (`cw_as_built_submitted`, Yes / N/A) and EF (`as_built_date`) are plain fields of the As-Built record, typed by hand from the B13 / D15 rows. Q68 proposed computing them from the CW and TE part approvals, and the calculation layer (dashboard "As-Built submitted") does not read the register yet (Q103). The As-Built record is one per site with one state, so the CW and TE parts are not approved separately.

**Proposed default / question:** Keep both as manual fields, with the existing record approval. Fill BU = Yes and EF = the approval date automatically on approval only if the owner confirms (setting `as_built.auto_fill_bu_ef`, default off). Confirm, and decide whether the CW and TE parts need separate records.

**Answer:** Proposed: split the As-Built CW and TE parts into two independent approvals inside the site file, or two linked records if the framework does not support independent parts. BU reflects correct submission of the applicable CW part, and EF reflects the TE part's submission date per the Master column definition; the submission date is not replaced with the approval date. Values are derived from the relevant part's events and approval is shown with an independent status/date. auto_fill_bu_ef stays disabled in its proposed form until this semantic difference is corrected; one part not applying does not disable the other.


### Q114

**FO / FT only for In-House work, and Procurement as a second source (Q52).** FO and FT are stored as the contractor (external party) of the Dismantle `cw` / `te` record. Q52 says they are typed only for In-House work and read from the active dismantle order of Procurement otherwise.

**Proposed default / question:** Dismantle holds the contractor for every part; Procurement scopes `CW Dismantle` / `TE Dismantle` stay informational. Confirm, or name the rule that picks Procurement.

**Answer:** Proposed: for external contracting, FO/FT comes from an approved, active Procurement order matching the site and the CW Dismantle or TE Dismantle scope. With several orders, the order is chosen explicitly in the Dismantle record; we do not use "the latest" indiscriminately. For In-House, the executing internal team is entered and is not forced to be represented as an external contractor. The approved executor's identity is kept historically, and any later change goes through versioning and review; we do not enter the contractor in two independent sources.


### Q115

**Local drafts of work data.** Should unsaved form data survive a reload in the browser?

**Proposed default / question:** Default: no; only view preferences are stored locally. Unsaved data is kept in memory with an unsaved-changes guard.

**Answer:** Proposed: keep display preferences locally, and unsaved data in memory with a clear leave warning. Sensitive work data is not stored automatically in localStorage. To improve the user experience, server-side draft saving is added under the user's permissions with a last-saved indicator and optional restore; a draft does not mean submission, approval or a calculation update.


### Q116

**Pipeline variant.** A: refined rings; B: flat segmented track.

**Proposed default / question:** Default: A, confirmed after real-code previews of both.

**Answer:** Proposed: keep A, the improved rings, as an initial option only per the stated default, without claiming the visual choice is settled. Two real previews in code are shown before final fixing, testing Arabic, RTL, narrow screens and light and dark modes. Each stage shows name, status and delay clearly, colour alone is not relied on, and simplicity and clear work tracking in ClickUp are observed.


### Q117

**Who may create shared saved views.**

**Proposed default / question:** Default: System Admin and Team Leads through a new `views.share` grant, delegable like any grant.

**Answer:** Proposed: System Admin and Team Leads, adding PM among those authorised, through a delegable `views.share`. The creator chooses the sharing audience within their scope only, and a shared view grants no access to blocked data or columns. Each user has private views, with clear permissions to edit/delete shared views and the ability to transfer ownership when their creator leaves.


---

## Optical Fiber purchasing and Q91 (migration 0042)

### Q135

**C-3 SLA values after the Optical Fiber redesign (migration 0042).** C-3 now measures PR issue → Optical Fiber approval (start event `PR:Optical Fiber`, end = the Optical Fiber approval date). The rule kept the values of the old planning link B03 (min 0, max 1 working day), which were set for "CW PR → Optical Fiber request".

**Proposed default / question:** Kept 0 / 1 working days. Give the target and the limit of PR issue → Optical Fiber approval (Settings → SLA, a new rule-set version).

**Answer:** Proposed: keep 0/1 working day temporarily as an inherited value, not as an agreed SLA for the PR:Optical Fiber → Optical Fiber approval cycle; no commercial duration confirming it is available here. The rule is tagged Pending SLA Confirmation and excluded from party evaluation and penalties until the target and limit are approved by PM and the Optical Fiber owner. After approval a new rule-set is issued with an effective date, without automatically re-evaluating the past.


### Q136

**C-4 SLA end event.** C4 now closes on the in-service date of the Optical Fiber record. The SLA end event of C-4 stays the installation date (`optical_fiber.installation_date`), because Q54 keeps the Master's end events.

**Proposed default / question:** Kept the installation date. Should C-4 end at the in-service date later (a new end event `optical_fiber.in_service_date`)?

**Answer:** Proposed: keep the installation date for the Master comparison measure, and show in-service as an independent event. After that, C-4 adopts the end `optical_fiber.in_service_date` because it represents service readiness, with an SLA, version and effective date consistent with the new definition. The installation date stays preserved; we do not swap the same measure's meaning historically without distinguishing the version.


### Q137

**C3 tasks that started before migration 0042.** An open C3 task whose clock had already started keeps its stored start (the CW PR date, old rule), as 0018 did for B-15; only clocks that had not started use the PR issue.

**Proposed default / question:** Kept as stored. Re-base the open C3 clocks on the Optical Fiber PR date instead?

**Answer:** Proposed: keep the start of clocks that have already started under their version, and do not re-base them in bulk. New clocks use the Optical Fiber PR date under the new rule. Correcting an existing clock is possible with a specific permission, reason, approval and before/after record, showing the correction's effect on the comparison; replacing the start with a guessed date is prevented.


### Q138

**A Grid Power or Optical Fiber request while C1 / C3 is still locked (Q92 applied to Q91).** C1 and C3 open after B1 (CW PR). A Grid Power record (C1 source) or a scope-Optical Fiber order with an Optical Fiber approval date (C3 source) submitted while that task is locked is refused with 409 until it opens; the draft is kept. Before 0042 a Grid Power request without Power-On was accepted on the register row.

**Proposed default / question:** Q92 default applied. Or: accept it on the register row and close C1 / C3 later by hand?

**Answer:** Proposed: allow saving a Grid Power/Optical Fiber draft before C1/C3 open, without approving achievement or closing the task while it is locked. On submission, the blocking reasons and missing requirements are shown and the entry is saved. If early work is contractually allowed, it is activated by an approved exception/waiver from the dependency matrix; we do not bypass the lock with an undocumented manual closure, and we do not impose CW PR on a site where CW does not apply.


### Q139

**Optical Fiber requests entered in the Optical Fiber register before 0042.** Their `request_no` / `request_date` are kept read-only (legacy) and still counted in `v_purchase_requests` until the site has a scope-Optical Fiber Procurement record. No Procurement record was created from them, because that would invent an approval and an Optical Fiber approval date.

**Proposed default / question:** The Optical Fiber team re-enters each one in Procurement (scope Optical Fiber). Or approve a one-time migration with a named approver and a rule for the missing Optical Fiber approval date.

**Answer:** Proposed: a one-time assisted migration to Procurement scope Optical Fiber drafts, linking each draft to the old record, with preview and duplication prevention. Only existing numbers and dates are moved; no approver or Optical Fiber approval date is invented. The Optical Fiber team completes the gaps, then records pass through the usual approval, and the old copy is excluded from counting once its replacement is approved. This is preferable to manually rewriting all requests.


### Q148

**An Optical Fiber execution record without an approved Optical Fiber purchase request.** It is a warning to the reviewer (`no_approved_hlc_pr`, Q96), not a refusal. C4 still cannot close before C3 (its predecessor), so the in-service date waits for the approved request.

**Proposed default / question:** Warning only. Should submitting any Optical Fiber record need the approved Optical Fiber PR?

**Answer:** Proposed: allow an Optical Fiber draft and notes/survey without an approved PR, with a clear warning. Starting actual execution or approving in-service and closing C4 requires an approved PR and C3 satisfied where procurement applies. An emergency exception is by permission, reason and explicit approval, not merely ignoring the warning; we do not prevent entering an early request or study that is not an execution commitment.


### Q149

**The Optical Fiber approval date at submit.** A scope-Optical Fiber order needs its PR No. and PR date; the Optical Fiber approval date is optional, so the PR can be approved first and the approval date added in a new version (which then closes C3).

**Proposed default / question:** Optional. Make it required (the request is entered only after Optical Fiber approves)?

**Answer:** Proposed: Optical Fiber approval date is optional when creating/submitting a PR because it is a request under follow-up, with PR No. and PR date mandatory. It becomes mandatory to record the Approved by Optical Fiber status and close C3. Internal request approval does not mean Optical Fiber approval and does not fill its date automatically; the actual approval is added with versioning and evidence per the path.


### Q150

**Several Optical Fiber purchase requests for one site.** Procurement allows several orders per site. C3 closes from the first one submitted while C3 is open (Q93); the Optical Fiber record links the approved one with the latest Optical Fiber approval date.

**Proposed default / question:** Confirm, or allow only one scope-Optical Fiber order per site (a new request = a new version, like Q55).

**Answer:** Proposed: allow several Optical Fiber requests for a site where the scope differs or there is a supplementary request, linking the execution record explicitly to the request(s) covering it. Amending the same request is a new version, not a duplicate request. C3 is not closed by the first arbitrary request and the chronologically latest is not chosen automatically; closure is when the approvals of the requests required for the approved scope are complete, ignoring cancelled ones and keeping the historical link.


### Q151

**The other date orders of Q96 for Grid Power.** The warnings are built for the Optical Fiber record and the scope-Optical Fiber order only. Grid Power keeps its one blocking rule (C-2 not negative); the order of its other steps (survey, layout, notice, MOS, acceptance, Power-On, billing) is not checked.

**Proposed default / question:** Give the step order of Grid Power to warn on, or confirm none.

**Answer:** Proposed: configurable ordering warnings for Grid Power: request ≤ survey ≤ layout submission ≤ layout approval, then works/notification and MOS according to type, then installation completion ≤ acceptance ≤ Power-On; billing follows the event stated in the contract and is not assumed always to be after Power-On. This is a draft order for the Grid Power team to verify, and non-applicable steps are skipped. The general order is a warning at first, while C-2 ending before it starts or bypassing safety conditions blocks approval.


---

## Gate-lock exempt list and Q97 team / scope match (0043)

### Q140

**Gate-lock exempt list: "nothing" was also ticked.** The owner's answer adds D1, B14, B15, D18, E2 and E3 to `calc.gate_lock_exempt_tasks`, but the form also had "nothing" ticked.

**Proposed default / question:** Read as adding the three groups (done in 0043, merged into the current value so an admin's own codes stay; tasks a closed gate held were opened by the migration through the normal unlock). If "nothing" was meant, remove the six codes in the setting; no code change.

**Answer:** Proposed: interpret the answer as adding D1, B14, B15, D18, E2 and E3 to the gate-lock exempt list only, keeping the existing extra settings and change log. Exemption does not cancel the task's dependencies, safety requirements or approval permissions. The codes are reviewed on the Settings screen; if the exception conflicts with a safety condition, the block remains in force.


### Q141

**Q97: which team may take an STA or ST order.** D37 (Scope Match) lists CW, Grid Power, CW Dismantle, Tower Erection, Site Adaption, TE Installation and TE Dismantle, not STA / ST (the analysis provider, B5).

**Proposed default / question:** Conservative: STA and ST have a row with no specialization ticked, so an STA / ST order that names a team is refused; an order without a team is accepted. Tick the right column in Settings when the owner decides.

**Answer:** Proposed: do not require a CW/TE execution team on an STA/ST request if the contract is with an analysis provider only. When a team is named, an analysis-qualified specialisation and an explicit scope-permission matrix are required; we do not assume Survey or CW qualify for STA/ST automatically. Until that is configured, the request is accepted without a team, verifying provider and contract eligibility, and assignment to an unqualified team is prevented.


### Q142

**Q97: a team without a specialization.** The Contractors register does not require the specialization of a team.

**Proposed default / question:** Conservative: such a team is refused on every checked scope (`team_scope_mismatch`, "has no specialization"). Alternative: make the field required in the Contractors register.

**Answer:** Proposed: a new team may be saved as a draft without a specialisation, but at least one specialisation is mandatory before activating it/assigning it to a scope requiring verification. Old teams without a specialisation appear in a data-completion report and accept no new assignments. We do not change historically approved orders retroactively; exceptions on running orders are shown for review.


### Q143

**Q97: the values of TeamSpecialization (Q104).** The list is free text until the owner fixes it. The match compares a team's specialization trimmed and case-insensitively with the columns of the table (seed: CW and TE).

**Proposed default / question:** If the real values differ (for example "Civil Works"), the admin adds them as columns in Settings. Better: fix the list in the Contractors register (`register_fields.options`) and use the same values here.

**Answer:** Proposed: use the same codes in the team-specialisation catalogue and the scope-match matrix; the agreed values are Tower RT / Tower GF / Adaption / TE / Dismantle / Grid Power / Fiber / Survey, with the ability to add an approved analysis specialisation. CW and TE are functional groups, so we do not confine all CW specialisations to the text CW. Teams support several specialisations, and old names convert through aliases instead of text comparison only.


### Q144

**Q97: scopes that are not in the table, and Optical Fiber.** A scope missing from the table (for example a scope added to the Procurement list later) accepts no team. Optical Fiber is seeded as exempt (the Optical Fiber request has no contractor team), so an Optical Fiber order is never checked, even if a team is named.

**Proposed default / question:** Conservative for unknown scopes; confirm Optical Fiber exempt, or name the specialization (for example an Optical Fiber team) that may be put on an Optical Fiber request.

**Answer:** Proposed: a new scope accepts no team assignment until its matching is configured. Optical Fiber is exempt from the team requirement when it is a service-provider request with no named internal/external team. If an execution team is named in Optical Fiber, a suitable Fiber specialisation, contract and task permission are required; Optical Fiber is not a general exemption allowing any team. Absence of a team stays acceptable where the request form states so.


### Q145

**Q97: what a later change re-checks.** A change of the table, or of a team's specialization, does not touch approved orders; a draft is checked again at submit (and refused then if it no longer matches).

**Proposed default / question:** Confirm that approved orders stay as they are, or ask for a report of approved orders that no longer match.

**Answer:** Proposed: keep approved orders and their historical rule version without silent amendment, and re-check drafts on submission. A report is added of running orders whose teams no longer match after settings or qualification changes, with a warning and corrective action. Expiry of a safety certificate or activation of Stop Work affects running-work eligibility under the safety rules, even if the original order stays preserved.


### Q146

**Q97: Grid Power.** D37 says Grid Power needs a CW team, and the seed has that row, but a Grid Power purchase request is entered in the Grid Power register (Q56), which has no team field and no check.

**Proposed default / question:** Keep the row for when Grid Power orders carry a team; decide whether the Grid Power register should check its contractor too.

**Answer:** Proposed: check the Grid Power party, active contract and scope at approval, and check team specialisation only if there is a named team. We do not treat the electricity company itself as a CW team, and we do not require a team in a non-existent field. When civil works are executed for Grid Power, a qualified CW order/team is linked explicitly; Grid Power and Optical Fiber remain separate paths.


### Q147

**Q97: who reads and edits the table.** Reading needs the Settings screen (`admin.settings` view); saving needs a System Admin or a delegation of `admin.settings` edit for all regions, a reason and the version; it is audited with before and after. No step-up is asked, as for the other light settings. The Procurement entry team does not see the table, only the refusal message.

**Proposed default / question:** Confirm, or ask for step-up on save and a read-only view for Procurement. Also open: the "CW Delivery Model" rule named in the old Q97 row is not built.

**Answer:** Proposed: allow Procurement to view the match matrix read-only within the scope needed for its work. Editing is for the System Admin or the appropriate `admin.settings` delegate, with reason, version and before/after record; material eligibility changes are subject to identity re-verification before saving. The CW Delivery Model is completed explicitly: Outsourced links to a party/contract and order, and In-House to a qualified internal team, without imposing Warehouse on direct CW at the site.


---

## My profile, email change, password, 2FA (0044)

### Q155

**Name in Arabic and position on the profile (migration 0044).** The owner listed name EN/AR and the position wording as self-editable "if the model has both". The API's `users` has one `display_name`; name EN/AR, position, team and region live in the staff registry, which is in the contract and the web mocks but not in the API database yet.

**Proposed default / question:** Self-editable now: `display_name`, `phone`, `locale`, `theme`. When the registry is built: `name_ar` self-editable like `display_name`; `position`, team and region stay admin-owned (they drive the registry card and assignments). Confirm.

**Answer:** Proposed: the user may edit the display name and phone per Q156, language and appearance. When the Staff Registry is created, they may edit their Arabic name with a change record, while the official title, team, region and roles are changed by the authorised officer because they affect distribution and permissions. The display label is separated from the official name if needed, and no visible field is created suggesting it is saved before its actual support is built.


### Q156

**Phone without approval.** The phone is a local sign-in identifier and is printed on the registry card, but the owner listed it as a self-edit field. It changes at once (unique, E.164, audited), with no step-up and no approval.

**Proposed default / question:** Keep as built, or ask for a step-up (password) when the phone changes. The registry phone (when the registry is built) follows the account phone.

**Answer:** Proposed: changing the phone used for sign-in requires recent identity re-verification and verification of ownership of the new number if a verification service is available, with E.164, uniqueness, audit and user notification. Without a means of verifying the number, an authorised-officer path is used instead of changing the sign-in identifier oneself unverified. The Staff Registry phone follows the account phone after a successful change; a separate contact number can be organised in an independent field.


### Q157

**Email change for an M365 account.** A request needs the password re-entered, which an M365 user does not have in Workspace; the API refuses it (403) and the page tells them to ask an admin. When M365 sign-in is built, should Workspace email follow Entra (and a request need an M365 step-up), and what happens on approval to a user with an Entra link, since the first-sign-in match uses the email?

**Proposed default / question:** Keep admin-only for M365 accounts until ADR 0002 sign-in is built; then require an M365 step-up and block approval while `m365_object_id` is set unless the new address is the Entra one.

**Answer:** Proposed: until M365 is activated, changing the Entra-linked account email remains through the admin under a documented procedure. After activation, tenant ID + object ID is the fixed identity link, not the changing email; the trusted email follows Entra data and the procedure requires M365 re-verification. A local approval separating the account from its corporate identity is not accepted, and two accounts are not merged automatically merely because the email matches.


### Q158

**Who is told about an email change.** In-app only: the deciders (System Admins and all-regions delegates of `users.edit`) on a request, the user on a decision. E-mail notifications are not built. Security practice also tells the old address when the email changes.

**Proposed default / question:** When e-mail is built: send the decision to both the old and the new address. Confirm.

**Answer:** Proposed: notify the account owner of the email-change request and its outcome inside the system, and send an alert to the old and new email when email is available, verifying the new one before activating it. Decision requests reach authorised officers only. Email being down does not justify dropping verification; a documented admin procedure is used until the service is complete, without sending sensitive data in the message.


### Q159

**"Waiting for enrolment" and "enforced".** A user whose two-factor waits for enrolment cannot sign in without the admin code, so self-disable needs a code and is not offered then; an admin reset keeps the enforced mark as it was (a self-enrolled user who is reset stays not enforced).

**Proposed default / question:** Keep, or make a reset always enforce it.

**Answer:** Proposed: reset keeps the previous enforced policy; resetting grants no exemption from a mandatory policy. The waiting for enrolment state allows the second-factor enrolment path only after identity proof and with a limited temporary permission, and does not open a full work session. Self-disable is not available when the second factor is enforced; recovery codes are temporary/single-use and audited.


### Q160

**Existing two-factor rows.** Migration 0044 marks every account whose two-factor is on (or waiting for enrolment) as enforced, because only admins could turn it on before.

**Proposed default / question:** Keep; an admin unmarks the ones that may turn it off.

**Answer:** Proposed: keep the enforced flag for old accounts that were activated administratively, with a migration report for review. Lifting enforcement is an independent action with permission and reason, not a side effect of reset. Two-factor authentication is enforced on admin and sensitive accounts per system policy; we do not re-describe old activation as self-enrolment.


### Q161

**Sessions after a self-disable.** Turning two-factor on yourself ends your other sessions (they never passed a code); turning it off leaves them, as an admin "off" does.

**Proposed default / question:** Keep, or end the other sessions too.

**Answer:** Proposed: end the other sessions when the second factor is disabled too, with recent re-verification for the operation and a security notification. The current session is renewed or ended per the session policy, and recovery codes tied to the previous enrolment are invalidated. Admin disabling follows the same rule; self-disable is not allowed when enforced.


---

## Logs and monitoring (0045)

### Q165

**Logs (0045): who is a Team Lead and who reads everything (B4).** The database reads two settings: `logs.audit.full_reader_roles` (seed `PM`) and `logs.audit.team_lead_roles` (seed `RFD_ACQ_TL`, `CW_TL`, `TE_TL`). A Team Lead reads the modules and regions of their Team Lead assignments.

**Proposed default / question:** Confirm the role lists, or name another way (a role property) to mark a Team Lead.

**Answer:** Proposed: keep PM among the global readers and RFD_ACQ_TL, CW_TL and TE_TL as the starting point for team leads, adding the actual Grid Power/Fiber leads when they have independent roles. A manageable role capability property is better than permanently relying on specific code names. A team lead's reading is limited to the modules, regions and validity period of their assignment, and does not give them the security log automatically.


### Q166

**Logs: audit rows without a module or region.** Configuration rows (users, roles, groups, settings) map to a module through `logs.audit.entity_modules`; a row with no module, or no region, is read only by a full reader (System Admin, Project Manager) or a `view_audit` holder for all regions.

**Proposed default / question:** Confirm, or say which configuration rows a Team Lead should see.

**Answer:** Proposed: keep general records or those without region/module for global readers or an explicit global grant. A team lead sees only local configuration records linked to their scope if clearly classified, without general user data or security secrets. Absence of classification does not become an open permit; it shows to the admin as a case needing classification.


### Q167

**Logs: alert e-mail.** Security alerts reach the System Admins in-app only; the API has no mail sender yet, while owner-answers-2026-11-04.md says security types go in-app and by email.

**Proposed default / question:** Confirm in-app now and e-mail when the mail service exists.

**Answer:** Proposed: accept in-system alerts temporarily during development, and complete security-alert email before production operation. Recipient and severity settings are manageable, with retry and delivery-failure logging. The email channel is not described as active before it is tested, and an external monitoring path is also preferable for alerts about the system itself being down.


### Q168

**Logs: default thresholds.** 5 failed sign-ins per identifier or account in 15 minutes, 20 per address in 15 minutes, an export above 5 000 rows, any sign-in from a new address once a person has a history.

**Proposed default / question:** Confirm the defaults, and whether "new address" should ignore the internal network ranges.

**Answer:** Proposed: accept 5 failed attempts/15 minutes per account or identifier, 20/15 minutes per IP address, and exporting more than 5000 rows as initial configurable limits. Rate limiting is applied gradually to avoid locking out users collectively behind NAT. A new-IP sign-in is a low-severity indicator by itself; trusted internal networks may reduce its severity without cancelling the other detectors, with the event always logged. IP is not considered conclusive proof of a new device or person.


### Q169

**Logs: monthly activity report as Excel.** `GET /reports/activity` answers JSON; the export service builds CSV jobs, not workbooks, so no xlsx variant was added.

**Proposed default / question:** Is an xlsx file needed, and with which sheets?

**Answer:** Proposed: yes, a monthly XLSX that can be filtered and printed is required. Proposed sheets: Summary, User Activity, Module Activity, Exports, Exceptions, About; About includes the period, region, filters and creation time. Sheets and fields are withheld according to the requester's permissions, and the Security Log is not merged into a general report; it can be exported separately by whoever holds its permissions.


### Q170

**Logs: export rights.** Exporting the Audit Log needs `export` on `audit` (or a System Admin) plus the reader rules; exporting the security log needs a System Admin, or `view_security_log` with `export` on `admin.security_log`. At most 100 000 rows per file.

**Proposed default / question:** Confirm the grants and the cap.

**Answer:** Proposed: adopt the stated export permissions with server-side verification of read rules and region scope, and a limit of 100000 rows per file. On exceeding it, narrowing the filters or explicit splitting is required without silent truncation. Every export is audited and processed as an asynchronous job at large volume, and the export contains no secrets or fields withheld from its owner.


### Q171

**Logs: chain order and the integrity check.** Rows are sealed at commit (commit order), not at insert, so a long transaction never holds the chain lock; the admin check runs inside one request and checks every row.

**Proposed default / question:** Confirm, and say whether a scheduled nightly check (raising `audit_integrity_failure`) is wanted beside the admin button.

**Answer:** Proposed: accept chain sealing at commit provided linking the event and seal is atomic, event loss on process failure is prevented, and concurrency and recovery are tested. Add a scheduled nightly check with `audit_integrity_failure` on a defect, and keep a manual check. A large check runs as a monitored job with progress indicators instead of a long web request; the check result, its scope and its trusted reference are saved, because a chain inside one database alone is not enough against a complete rewrite with high privileges.


---

## Dashboard owner answers (0046)

### Q175

**Manual central items in a regional or site figure (Q118, migration 0046).** A manual percentage is a project-wide value. It now counts by its weight in every Project Status figure, also a region, a filtered view and one site (so `meta.central_items_hidden` falls to 0 once every central item has a value, as Q118 asks).

**Proposed default / question:** Confirm, or say that a manual value counts only in the project-wide figure (regional and site figures would then leave it out again).

**Answer:** Proposed: a central manual value enters the overall project percentage only, and is not copied into a site or region percentage merely because it is available. In the regional view an independent item "central at project level" may be shown outside the local completion percentage, with a clear `central_items_hidden`/excluded count. The value is distributed only by an approved allocation rule and weights; that way not all sites look advanced because of central work that does not concern them directly.


### Q176

**Who enters the manual values.** The Project Manager (role codes of the setting `dashboard.manual_items.roles`, default `PM`, on an all-regions assignment), a System Admin, or anyone holding `dashboard.project_status` edit for all regions (a grant or a delegation). No step-up is asked.

**Proposed default / question:** Confirm the holders, and whether a step-up re-authentication is wanted.

**Answer:** Proposed: PM with a global assignment, System Admin, and whoever is explicitly delegated to edit `dashboard.project_status` for all regions. Every edit includes a value, effective date, reason, source and before/after record. Step-up is not required for every routine operational update; it is required for changes to weights/formula/permissions, and historical corrections are subject to review per Q178.


### Q177

**Planned % and SPI with manual items.** A manual item has no baseline, so under the 0039 rule ("Planned only when every measured item has a plan") Planned and SPI stay "not available" while any manual item is measured.

**Proposed default / question:** Should a manual item carry a planned percentage (for example a target date or a planned value per month), or be left out of Planned only?

**Answer:** Proposed: give central manual items an approved time-sequenced plan, as a planned percentage at a specific date or a monthly curve. The Actual/Planned indicator is calculated on a matching set of items and weights; we do not include the item in actual and exclude it from planned and then call the result SPI. Until the plan is complete, the overall indicator shows as unavailable, and a separate partial indicator may be shown with a coverage percentage. If the indicator is not based on actual EV/PV, the ratio is called a completion-versus-plan indicator and is not presented as EVM SPI.


### Q178

**Back-dated manual values.** An entry may take any effective date up to today; figures computed for a past date use it, saved snapshots do not (they keep the values known when they were taken).

**Proposed default / question:** Confirm, or limit back-dating (for example to the current month).

**Answer:** Proposed: entering a dated value within the current month is available to the authorised person with a reason; editing a previous closed period requires a historical-correction permission and documented review. Effective date is separated from recorded at, and future dates are prevented for these actual values. Original snapshots stay fixed, and a separate corrected version is created when needed stating its effect, without erasing what was known at the time.


### Q179

**Suspension against an attribution period (Q122).** A working day under a Change Control suspension is left out of the delay even when an attribution period covers it. Periods of the same task may not overlap (422 `period_overlap`), so `overlapping_periods` is always 0.

**Proposed default / question:** Confirm that the suspension wins, and that overlapping periods should be refused rather than shared.

**Answer:** Proposed: an approved suspension excludes the working days it covers from attributable delay, even if a responsibility period covered them. Overlapping approved periods for the same task are prevented; a day/period may be split between parties only if an explicit shares model is added guaranteeing a total not exceeding 100%. Suspension days are shown separately and are not deleted from overall reports or counted again as baseline compensation.


### Q180

**The days of a suspension.** From the approval date of the suspension up to the day before the approval date of the next resumption (or the reference date while not resumed); only approved or applied Change Control records count.

**Proposed default / question:** Confirm the dates used (approval dates, not requested or effective dates).

**Answer:** Proposed: the approved actual effective dates of suspension and resumption are used, not the approval date automatically; with no explicit effective date, the default is the approval date. The window is from the suspension start inclusive to the resumption start exclusive, calculated in working days, or up to the reference date if not resumed. The system keeps both effective and approval dates and the reason for retroactive effect, and does not apply a draft or rejected request.


### Q181

**A late task without a due date.** A closed SLA clock over its maximum but with no due date keeps the 0039 figure (days over the maximum) under the default party; periods cannot apply because there is no day window.

**Proposed default / question:** Acceptable, or should the window be rebuilt from the SLA start and maximum?

**Answer:** Proposed: rebuild the delay window from the SLA start, its maximum limit and the calendar with their versions, taking approved suspensions and amendments into account. If these inputs are available we determine the actual late days and allow attributing them; a total-days number without a window is not enough. If the start or rule is missing, a data gap and unattributed delay are shown, and no default party is charged with approved responsibility.


### Q182

**Who records attribution periods.** The task's reviewer = a holder of its L2 level (or of the review level of an older 3-level task), a System Admin, or a holder of `dashboard.delay` edit in the task's region. L1 cannot propose a period.

**Proposed default / question:** Confirm, and say whether L1 may propose periods that L2 then confirms.

**Answer:** Proposed: allow L1 to propose attribution periods, party, reason and evidence, with no effect on evaluation until L2 approval. The competent L2 or an explicit delegate approves within the region, with a person prevented from approving their own proposal. The admin can manage correction with permission and reason; approved attributions, their versions and their withdrawal stay in the record.


### Q183

**Delay attribution still marked draft.** The health index lost its draft label (Q121); delay attribution keeps `draft: true` because Q122 answered the periods only.

**Proposed default / question:** May the draft label of delay attribution be removed too?

**Answer:** Proposed: do not remove the draft flag now merely because period entry is complete. It is removed after completing the Change Control linking, day-window correctness, attribution approval, duplication prevention, and verification with samples including N/A, suspension and historical correction. Then the rule version and its effective date are fixed; approved and unapproved can each be shown with their status instead of one reliability state for all data.


### Q184

**Naming the contractor or external party of a period.** For the parties `contractor` and `external` the period may name an external party (optional).

**Proposed default / question:** Should naming it be mandatory for these two parties?

**Answer:** Proposed: an External Party name/ID is mandatory to approve a period of type contractor or external. It may be left unspecified in the draft only, and does not enter the scorecard until it is specified and the period approved. The party is chosen from the register and linked to the contract/order where applicable, with an "unknown" option as a pending state, not as an evaluable party.


### Q185

**Milestones of a view (Q126).** The view filter keeps the milestones whose stage is a whole member of the view: CW = MS2 to MS4, TE = MS5 to MS9. A view made only of single tasks (O&M: TE FAC D18 and Z1) shows the stages of those tasks (MS10). CW FAC (B15) counts in the CW view's SLA and delay but does not add MS10 to the CW pipeline.

**Proposed default / question:** Confirm.

**Answer:** Proposed: accept CW = MS2–MS4 and TE = MS5–MS9 according to the stated stage boundaries, showing CW FAC within post-handover follow-up without adding it as a new CW completion stage. In O&M the relevant D18 and Z1 tasks are shown, and showing MS10 is not understood as completion of all the stage's tasks. Project Overview shows the full chain, and HOTO remains the end of operational handover with independent Final Closure/FAC follow-up.


### Q186

**Snapshot catch-up and past-date snapshots (Q127).** If the server was stopped on a Sunday or a month end, the daily job takes the missed snapshot within 7 days (setting `dashboard.snapshot_catchup_days`), computed as of that date from dated facts; blocked gates are live only, so such a snapshot records none. A date that is both Sunday and month end is one snapshot with both kinds.

**Proposed default / question:** Confirm the catch-up window, and that the weekly snapshot on Sunday (setting `dashboard.snapshot_weekday`, 0) is wanted rather than Thursday (the last working day of the week).

**Answer:** Proposed: a 7-day catch-up window is acceptable as a start, and the weekly snapshot is at end of Thursday in the Africa/Tripoli timezone, plus each month end. If the historical gate state cannot be rebuilt, it is recorded as "not available historically", not 0 blocked gates. A rebuilt snapshot and its generation date are tagged and do not replace an original snapshot; the event log as known at the cut-off is used if available, and duplicating a date that combines weekly and monthly is prevented.


### Q187

**Excel export layout (Q127).** The workbook has one sheet `Dashboard` (section, item, metric, value: the same rows as the CSV) and one sheet `About` (reference date, basis, scope).

**Proposed default / question:** Is one sheet per section, or the layout of the Master's Dashboard sheet (D67), wanted instead?

**Answer:** Proposed: an XLSX file with Project Overview, CW and TE sheets, with supporting sheets for detailed data when needed and About for filters, date, definitions and versions. Export is from the same interface data and calculations, in print-suitable formatting, without requiring a literal copy of the old Master design. Flat CSV stays available for analysis; Arabic later, and the interface dark mode does not impose dark printing.


---

## File storage protection (0048)

### Q195

**Storage: virus scan defaults.** The API default is `MALWARE_SCAN=off` (a warning at start-up); the installer turns the scan on when the owner says yes. `SCAN_FAILURE` defaults to `fail_closed` (uploads answer 503 while clamd is down). Zip exports and log exports also pass the scanner, so a clamd outage stops them too.

**Proposed default / question:** Confirm the default for a fresh install (scan on, not asked), `fail_closed` for uploads, and whether generated exports should skip the scan.

**Answer:** Proposed: run file scanning by default in the production installation, with fail_closed for incoming files when the scanner is down, a retryable message and draft saving. Attachments stay in quarantine and are not made available before passing the scan. Re-scanning internally generated CSV/XLSX/records without user attachments may be bypassed, provided the content is sanitised; a ZIP containing uploaded files verifies each file's cleanliness and does not bypass quarantine. The setting explains the scan scope and does not stop all export indiscriminately.


### Q196

**Backup: database dump and WAL.** The nightly `pg_dump` and the WAL archiving (RPO 15 minutes, owner-answers-2026-11-04.md) are not in the repository. The file backup (restic, `infra/backup`) needs the matching database dump to restore anything.

**Proposed default / question:** Who runs the database dump and WAL archive, where they are kept, and whether they go to the same restic repository or to another one.

**Answer:** Proposed: the database/operations officer in IT runs automated backup and its monitoring, and the project owner is responsible for providing the alternate owner and approving the recovery plan. To achieve RPO 15 minutes, base PostgreSQL backups compatible with continuous WAL are prepared; the nightly pg_dump is an additional logical copy, not the basis of PITR from WAL. Backups are kept encrypted, linked to application versions and their attachments, in an independent destination off the server and a copy off the building; they may stay in the same backup system with separated permissions. People's names, RTO and retention duration are completed in the operations register before production, and a full restore is tested.


### Q197

**Storage: second copy.** MinIO bucket replication to the standby server or another building (ADR 0008 item 9) is set up on the server, not by this repository.

**Proposed default / question:** Confirm the owner and the network team own it, and that the restic copy in another building is enough as the one off-site copy until then.

**Answer:** Proposed: IT/the networks and storage team runs replication and its monitoring, and the system owner follows up its acceptance. An off-building restic copy suffices temporarily as an off-site copy if it is encrypted, includes the database, files and necessary keys, and has passed a restore test. Replication to standby is not a substitute for versioned-history backup, and we do not declare failover readiness before testing it.


### Q198

**Storage: master key custody.** `FILE_ENC_KEY` lives in `pmis.env` and must be kept offline too (without it the stored files are unreadable). Rotation is supported (`FILE_ENC_OLD_KEYS`, `storage-cli.js rewrap`).

**Proposed default / question:** Who holds the offline copy (two people, sealed envelope?), and whether a vault or KMS should hold it later.

**Answer:** Proposed: a security/IT officer and an authorised alternate keep a key-recovery means under a documented custody procedure; unknown people's names are not assumed. An encrypted recovery copy is kept separate from the backup data, with restricted access and a use log, and the key is not added to git or support logs. A secret manager/vault is preferable for production; rotation keeps old keys as long as data/backups need them, after testing decryption and recovery.


### Q199

**Storage: streamed decryption and tamper detection.** The file is one AES-256-GCM stream with one tag at the end (the envelope holds the tag). A changed byte is detected when the stream ends, so bytes before it may already have reached the client, and the download then breaks. A chunked format would verify each part but changes the envelope.

**Proposed default / question:** Accept the single-tag design (the bytes are the user's own, already checked by sniffing), or ask for a chunked format before go-live.

**Answer:** Proposed: do not accept sending plaintext before verifying the GCM tag. The single-tag format may be kept if full verification happens in a protected temporary space before the response starts, then the verified file is served; sniffing does not substitute for cryptographic integrity verification. For large files that genuinely require streaming, an independently authenticated chunk format is added with protected order, length and finality, an envelope version and a migration plan. What is required before production is guaranteeing that unauthenticated bytes are not exposed, not forcing a format rewrite if the first path achieves that.


---

## Stream templates and TPL-MASTER (0051)

### Q205

**Stream templates: which task a Master column writes (migration 0049).** The Master has one column where Workspace has two tasks, and the spec table (registers-and-streams §2.3) names both: CW MOS Planned/Actual (AY, AZ) are B8 or B9; CW Installation Planned/Actual Start and End (BK:BN) are B10 or B11; the item lists BA:BC and BD:BJ sit on B10 and B11; Report/Layout Submitted and Approved (AR, AS) are B5, B6 or B7. Snags Found/Cleared (BS, BT, EG, EH, FC, FD, FH, FI) are Yes/N/A lists in the spec but the QC snags are records.

**Proposed default / question:** Seeded in `template_task_fields` (data, editable): AY/AZ on B8, BK:BN on B11, the snag lists as plain task values (the QC snags stay the QC module's), AR and AS not mapped (read only), AT/AU/CG/CH/DB/DC mapped to the submitted and approved dates the workflow sets (read only). A task with no Master column (A1 to A5, B1 to B3, B6, B9, B10, C1 to C4, D1, D4b, D12, D17 and so on) has its own Planned Date and Actual Date columns. Confirm the mapping, or say which task each Master column belongs to.

**Answer:** Proposed: do not adopt assigning AY/AZ to B8 and BK:BN to B11 as a general rule if the column covers more than one activity. The scenario/scope determines the corresponding task; if two activities apply, detailed fields are used for each with a documented Master projection, such as the earliest start and latest end of the required works, instead of writing to one task arbitrarily. AR/AS stay read-only until the B5/B6/B7 split is defined, and Snag statuses are derived from the unified QC register when linked; inherited fields stay for comparison only. Event columns generated by the workflow are kept read-only, and tasks with no Master column have independent date columns; ambiguous mapping blocks import and shows to the reviewer.


### Q206

**A row of a stream template is submitted, so it needs its actual date.** The upload enters each task as L1 and submits it (the task screen's submit needs the actual date and the mandatory documents). A row that only brings a planned date or a value, with no actual date on the task, is refused (`actual_date_required`); a task whose mandatory document slot is empty is refused (`mandatory_slots_missing`, upload the document on the task first).

**Proposed default / question:** Planning dates and values are saved on the task screen (the save does not submit). Confirm, or say that a template may save an entry without submitting it (the row would then have no L2 decision).

**Answer:** Proposed: support two explicit template modes: Save Draft/Planning and Submit for Review. The first saves the plan and incomplete values without an actual date or submission documents, and generates no L2 decision or achievement. The second requires the actual, documents and the usual task conditions. A preview of each row's result is shown, and planning cells alone are not interpreted as an automatic approval request.


### Q207

**Who maintains the template field mapping.** `master_columns`, `template_task_fields`, `template_task_rules` (Dismantle E1 to E3 excluded, B14 and D4b calculated) and `template_parts` (the sheet names of TPL-MASTER) are configuration; a change issues the next template version, but only a migration changes them today.

**Proposed default / question:** Add an admin screen (a delegable `templates.edit` action, reason and audit like the other settings) in the next step. Confirm the rule and the owner of the screen.

**Answer:** Proposed: add a template Mapping management screen owned by the System Admin, with `templates.edit` delegable for it. Every change has a reason, version, preview of impact on templates, calculated fields and sources, and a test before publishing. The screen does not allow turning a calculated or register-owned field into a direct write bypassing the path; a documented logical update is required, and old templates and their acceptance policy are kept.


### Q208

**Locked tasks in an upload.** TI-04 says a cell in a locked step is held until the earlier approval exists, and Q81 says a closed gate locks the next stage's tasks. Built: a task locked because a predecessor is not approved is held `pending_previous_approval` (released by the next send once it opens); a task locked by a closed gate is refused (`gate_locked`, the gate may stay closed for weeks). A task that is in review or approval is held (`open_submission`).

**Proposed default / question:** Confirm the difference, or hold gate-locked rows too (a send then keeps them until the gate opens).

**Answer:** Proposed: also keep gate-blocked rows as held with reason `gate_locked` instead of rejecting them and losing the work, with `pending_previous_approval` and `open_submission` remaining independent reasons. Held rows are not applied automatically on opening; the authorised person re-previews and resubmits them with re-checking of version, permission and data. The uploader sees what was saved, what was applied and what is waiting, and can cancel or replace the row without duplication.


### Q209

**Starting a pending task from an upload.** The task screen needs "Start" before entry; an upload does it for the uploader: the start date is the row's actual start when typed, else today (the same default as the Start button).

**Proposed default / question:** Confirm, or require the actual start in the row when the task is still pending.

**Answer:** Proposed: for a pending task, importing an actual start/completion requires an Actual Start Date or an existing documented start date, and we do not use today for an old work date automatically. A single-event task may use its actual date as the start only if its definition states so. A planning-only row does not start execution; import keeps the original date and its source and records entry time separately.


### Q210

**What TPL-MASTER does not write.** Identity C:T (RF & Design sheet), baseline U, scope X:AG (changed only through Change Control), the calculated columns, Dismantle FN:FW (the Dismantle sheet) and Issue GA:GE (the Issue Log sheet) are shown grey and ignored with a warning; the register sheets of the file carry what the registers own. The scope flags and the baseline have no batch flow of their own.

**Proposed default / question:** Confirm that the Master sheet never writes scope or baseline, or say how a scope change by file should be approved (Change Control, BP §03).

**Answer:** Proposed: the Master does not write scope, baseline or calculated fields directly. Scope amendments/re-baselining are Change Control linking reason, approval and date impact, and a dedicated bulk file creating draft requests for this path may be supported. RF & Design, Dismantle and Issues remain their own sources; grey cells come with an explanation and a difference display where a different value exists, and import is not declared successful for these ignored cells.


### Q211

**TPL-MASTER and the Master comparison.** A file is a Workspace-issued template (hidden `_tpl`); the real Master has none (Q1). Every row keeps its source (`Sheet!row`, file name and hash) and its diff against what Workspace holds; the comparison report is the list of those diffs per part.

**Proposed default / question:** Confirm that the real Master reaches Workspace through the one-time import (`tools/master-import`), and that TPL-MASTER is the path for files Workspace issued. Say whether the comparison report needs its own screen or export.

**Answer:** Proposed: use the legacy import path for the real Master, and the TPL-MASTER path for system-issued templates. We need repeated comparison runs for old copies as a reconciliation preview without repeating data migration or writing over approved data. A differences screen and XLSX export are required including site, field, both values, source, reason and resolution; the fingerprint, Sheet!row, time and user are kept, with clear approval before applying any difference.


### Q212

**Register-owned fields and write-through.** The Q73 owner update (2026-10-31) lets a work view edit a register-owned field through the register. A template does not: the register-owned columns (B13 BU and D15 EF from As-Built, the vendor CD, the dates of tasks whose date comes from a register such as B1 to B3, C1 to C4 and D1) are grey, and the file says "enter register data in its register".

**Proposed default / question:** Confirm, or say which register-owned fields a stream template may write through to their register (each would be a register batch of its own, with the register's L1 and L2).

**Answer:** Proposed: the rule is one source for each field; a template may support write-through only if it creates/updates a draft in the owning register subject to its L1/L2, stating the result for each register. Until that is built, the fields stay grey and the competent register's template is used, including B1–B3, C1–C4 and D1. BU/EF are derived from As-Built events after Q113, so no independent write path is opened for them; the work template is not used to bypass register permissions.


---

## Two-level conversion and permits per stream (0050)

### Q215

**Conversion of old 3-level items (migration 0050): what happens to the review level's holders.** An open item waiting at the old review level moves to L2 and is asked of the old final approvers only; the reviewer is no longer asked, a pin on a reviewer is cleared, and an all_members L2 gets its own votes in a new round.

**Proposed default / question:** Keep, or should the old reviewer be told that the item moved on (today only the L2 holders get an in-app notice)?

**Answer:** Proposed: keep moving open items to the final L2 under the new path, notifying the previous reviewer and the entry owner of what changed and which party is now required. Non-transferable votes are cancelled and a correct approval round starts without inheriting the approval of a person no longer authorised. The old-path snapshot, migration number and reason are kept, and a completed approval is not amended retroactively.


### Q216

**Level actors of the dropped path.** For converted open items the `task_level_actors` / `register_level_actors` rows at level 2 and 3 are removed (the acts stay in the step history and in the audit row), so the approval path shows no reviewer who never became L2.

**Proposed default / question:** Keep, or keep the old review acts visible as history on the task screen?

**Answer:** Proposed: show old review actions in the task history tagged "previous path before conversion", with actor, date and decision. Their rows may be taken out of the active approval path, but the historical review does not disappear from the user interface or audit. What was not implemented is not shown as a completed approval; the historical snapshot is separate from the currently authorised list.


### Q217

**Items on one level.** The conversion handles `levels_required = 3` only. A rare open item frozen on a 1-level snapshot (before 0032) is left as it is (one level, self-approval, step-up).

**Proposed default / question:** Convert these to L1/L2 as well (it would add an L2 approver they never had)?

**Answer:** Proposed: convert old open single-level items to L1/L2 after an impact report, identifying a valid L2 and notifying their owners; self-approval does not remain a hidden exception. With no L2, they are kept as draft/blocked with a setup warning, and no approver is invented. Completed items keep their old-path history; any alternative emergency action needs a documented exception with a specific permission.


### Q218

**Cell level 2 is retired, not deleted.** `matrix_cells.retired_at` is set; the data and holders stay for history and for the audit rows. A workflow draft that copies stage cells copies them retired.

**Proposed default / question:** Delete the retired cells after a retention period, or keep forever?

**Answer:** Proposed: keep retired cells and their assignments as an inactive historical reference, not copied into new paths as active permissions. They are not deleted before an approved retention policy and checking references and audit; they may be archived later. We do not set eternal retention or automatic deletion by an arbitrary period in this answer.


### Q219

**Default L1 of Permits & HSE.** The owner said CW permits are entered by the CW team and TE permits by the TE team but named no roles. Defaults seeded: `permits_hse` L1 = Site Engineers (CW), `permits_hse_te` L1 = Site Engineers (TE); L2 = CW Team Lead / TE Team Lead.

**Proposed default / question:** Confirm the roles (for example the Project Support or the Acquisition team may enter some permits, such as Civil Aviation or City Council).

**Answer:** Proposed: keep Site Engineers (CW) → CW Team Lead for the CW path, and Site Engineers (TE) → TE Team Lead for the TE path. Project Support/Acquisition may be delegated to enter specific types within their scope, with the appropriate approver for the permit type remaining. The responsibility matrix is the reference, and choosing a permit type grants no admin permission or self-approval.


### Q220

**Which stream a permit type belongs to.** `permit_types.stream`: Access - CW and PTW - CW are CW; Access - TE and PTW - TE are TE; every other type (City Council, Civil Aviation, Security Clearance, Other, Access - Survey, Access - QC / Maintenance, Access / PTW - Dismantle) has no stream and is entered on the Permits & HSE row, which covers CW.

**Proposed default / question:** Which stream enters the Dismantle permits and the types with no stream? The stream is data (Settings), so it can change without code.

**Answer:** Proposed: assign the stream by the permit's activity, not the permit name alone: Dismantle CW to CW and Dismantle TE to TE, and survey to RF/Design or CW according to purpose. City Council, Civil Aviation and real-estate permits are within the shared Acquisition/Design path, and QC/Maintenance within the relevant path or O&M after handover; security and general access link to the required scope. Where the model cannot represent shared/Acquisition/O&M, it is completed instead of assigning everyone to CW; Other requires choosing a stream and approval owner, and the setup is configurable.


### Q221

**Existing permit records and the new rule.** A permit already in entry keeps its draft; the entry check runs when a version is created or the permit type moves to another stream. A TE draft started by a CW holder before 0050 can still be edited and submitted by its holder.

**Proposed default / question:** Keep, or re-check every open permit draft against the new row?

**Answer:** Proposed: re-check the permission of all open permit drafts on saving and submission under the current rule, without deleting them. If the type moves to TE, an unauthorised CW holder loses the right to submit and the draft is transferred to a qualified officer with notification. Approved records keep their history, and any changes to them are reviewed as a new version with the correct permissions.


### Q222

**The form does not yet hide permit types the user may not enter.** For Procurement the catalogue returns `entry_scopes`; for permits the refusal comes at save (`not_eligible_holder`, naming the stream).

**Proposed default / question:** Add a list of the permit types the caller may enter to the register catalogue so the type list shows only those?

**Answer:** Proposed: yes, the catalogue returns the permit types the user is allowed to enter according to their role, region and delegation, stating unavailable types when needed without leaking data. Permission is checked again on the server on saving and submission; hiding the option alone is not permission control. An old disallowed draft appears in a suitable state allowing a transfer request instead of being lost.


---

## Documents on registers and QC snag photos (0047)

### Q225

**Who edits a site field such as near_airport, and is it approved?** The Site Register has no L1 / L2 path for its own attributes yet (sites come from the Master import). Migration 0047 edits a site custom field directly through `PATCH /sites/{id}` (`sites` edit in the region plus the field-level rule), audited with before and after, without an L2 step.

**Proposed default / question:** Direct edit by `sites` edit holders, audited; the field can be made read-only for chosen roles in the field-level rules. Confirm, or say whether a site field change must go through L1 then L2 like a register record.

**Answer:** Proposed: a direct audited edit for descriptive attributes that do not affect rules, with field and region permission. Attributes affecting safety/permits/scope, such as near_airport, go through a change proposal and L2 approval or the appropriate Change Control, then requirements and gates are re-evaluated. The old approved value is kept until the decision, and a direct edit does not allow dropping a required aviation permit.


### Q226

**B1's rule when a site has several Procurement records.** `procurement.delivery` reads the latest version of each Procurement record of the site whose scope is a source scope of B1 (CW, Tower Erection, Site Adaption); a voided record does not count.

**Proposed default / question:** The PR e-mail applies when any of them is Outsourced; otherwise the delivery of the latest one decides; with no record the slot waits as "not required" and Data Entry can still declare it.

**Answer:** Proposed: the required document is determined from the approved, non-cancelled Procurement orders covering the B1 scope, using the latest approved version of each order, not the latest draft. If any required scope is Outsourced, the PR e-mail is required for that scope; a mixed case is not settled by "the latest order". Absence of an order or unknown delivery shows Unknown/Pending determination, not a confirmed Not required; the document may be uploaded early, and the task is not approved until the rule is settled.


### Q227

**Register documents on a record that is the source of a task (Q43).** Such a record keeps using its task's slots; when the library also places a document on the register, the record gets its own slot too, and both are checked at Submit.

**Proposed default / question:** Both are kept and checked. Should register placements be skipped for records that feed a task?

**Answer:** Proposed: one logical document requirement per purpose, which may link to the task and register together without asking the user to upload the same document twice. Where the purpose differs, clear separate requirements are created, and where it matches, one approved file/version suffices with eligibility checked in both places. Submission is prevented if a genuinely mandatory requirement remains missing, not because of a repeated placement of the same requirement.


### Q228

**Register records without a site (Contractors, Risks, Meetings).** The slot table needs a site and a region, so a global record has no document slots.

**Proposed default / question:** No slots on global records. Is a document needed on any global register?

**Answer:** Proposed: yes, general registers need attachments; examples: contractor contracts and certificates, meeting minutes, and general risk evidence. Document linking to the register is added with optional site/region where not applicable, and permission is derived from the register and project scope. We do not create a fictitious site, and we do not leave important contracts as textual references only.


### Q229

**A new version of an approved record.** The slots follow the logical record; a new version reopens the approved slots as "uploaded" with their files (Data Entry may replace a file) and they go through L2 again. A voided correction gives them back their approval.

**Proposed default / question:** As built. Should a new version instead start with empty slots?

**Answer:** Proposed: the new version keeps the previous document links with the ability to replace, without copying files or automatically reusing their approval for a material change. L2 reviews the affected documents, and unchanged ones may inherit their approval under an explicit policy with a clear record. The previous approved version stays valid until the replacement is approved; cancelling a correction draft returns the display to the previous version and does not invent a new approval. Actual withdrawal of a document has its effect and is not cancelled because another draft was cancelled.


### Q230

**Who raises a QC snag, and who holds L1 / L2 of a snag.** owner-answers-2026-11-04.md says the site engineer uploads the fix and the L2 approves; it does not say who raises the snag. Migration 0047 lets anyone with Quality `create` in the region raise it, and takes L1 / L2 from the Quality register's row of the Responsibility Matrix (B11).

**Proposed default / question:** As built; the Quality row's cells are set by the admin. Confirm, or name a separate Matrix row for QC snags (for example per stream CW / TE).

**Answer:** Proposed: whoever is authorised for Quality create within the region can create a snag, with L1/L2 imported from the responsibility matrix. We need to separate CW and TE permissions/rows where execution and approval teams differ, without requiring a separate software module. The assigned site engineer uploads repair evidence and qualified QC/L2 approves it, preventing self-approval and recording the discoverer, executor and approver each separately.


### Q231

**"All members must approve" on the L2 of a snag.** Snags follow the any-one-member rule (with B5 self-approval and the B10 no-holder alert); a Quality L2 cell set to "all members" is treated as any one member for snags.

**Proposed default / question:** Any one member. Is a group vote needed for snags?

**Answer:** Proposed: any one qualified member suffices by default, but if the L2 cell is set to all_members it must be respected in snags too. We do not ignore the matrix setting silently; either support the rule or prevent choosing it for this module with a clear message. A default collective vote is not imposed on all defects, and protection from self-approval and the missing-authorised-person warning remain in force.


### Q232

**Photo dated after the upload, and the in-app camera rule.** A photo whose EXIF date is in the future is accepted (only "before the raise" is refused); photos are accepted from any camera until the mobile app exists (owner-answers-2026-11-04.md "Proof tasks (MOS, QC) accept the in-app camera only").

**Proposed default / question:** As built; the one-day tolerance is fixed (`qc_exif_tolerance`, API constant) per the owner answer. Should a future EXIF date be refused, and should the tolerance be a setting?

**Answer:** Proposed: a photo with future EXIF exceeding the current one-day margin is not accepted; the violation is kept as pending evidence/an exception and is not accepted as repair proof until reviewed. The margin becomes an audited setting with a specific permission, keeping the current value as default, and timezones are unified. Defect-discovery photos may precede its recording date, while repair proof does not precede the required event outside the margin. Until an app camera is available, upload acceptance is declared a transitional solution; EXIF is editable, so it alone is not considered conclusive proof of place or time.


### Q233

**Default snag type.** No snag type was seeded before; migration 0047 seeds `QC_GENERAL` (1 photo, JPG / PNG / HEIC, 20 MB, blocks the PAC / FAC of its stream) so a snag can be raised at once.

**Proposed default / question:** Keep it as seed data, editable in Settings. Send the list of snag types and their photo rules (minimum count, shot types).

**Answer:** Proposed: keep QC_GENERAL as an initial editable type, with a minimum of one photo and the stated formats and size after verifying their actual support. Blocking is derived from severity and the acceptance rule for the scope; for the unclassified general type the rule is conservative, without making every future note always blocking. CW and TE catalogues are prepared for types such as civil works, earthing, cabling, power and labelling, with photo requirements per type for review; these examples are not presented as a final agreed list.


### Q234

**Quality register record of type "snag" and the QC snag.** The Quality register (0025) has a record type `snag` (data only), while the PAC / FAC block and the photo flow use the QC snags (`snags`). They are separate objects today.

**Proposed default / question:** Separate. Should a Quality "snag" record create (or be) the QC snag?

**Answer:** Proposed: unify Quality snag and QC snag as one work entity, with one ID, status, Severity, photo path and approval; two views of the same entity may remain. If two technical tables are kept, the link is 1:1, managed automatically and retryable without duplication, with a unified effect on PAC/FAC. Existing records are migrated, detecting duplicates and reviewing gaps, and a snag is not closed merely because a general record was approved without the required repair evidence.

