# Sustainability and ethics gate on the business case (#3864)

Sustainability metrics (value with unit, source and decision — a bare
number is refused) and an ethics review (conflicts declared, reviewer,
decision; blocked stops approval) on the existing business case, with
`require_sustainability` / `require_ethics_review` settings off by
default. Rules, SQL doors and tests; migration 11624 expanded in place,
no new table, no parallel engine.
Settings toggles and case-form fields on the business-case panel, contract schemas and bilingual labels added; the sustainability report side assembles in the Report Center carrier.
