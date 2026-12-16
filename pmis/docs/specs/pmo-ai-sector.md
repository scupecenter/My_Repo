# PMO AI sector rules: contracts, scheduling/risk, finance review (AI-06/09/10)

Pure deterministic rules in `pmo-ai-sector.rules.ts` over objects this carrier
already owns (programmes, dependencies, Monte Carlo, capacity, optimization,
AI planning, controlled documents, delegation limits). No second engine, no
live model call, no new table. All surfaces off by default
(`PMO_AI_SECTOR_SETTINGS`); an admin chooses and activates, no coding.

- **AI-06 contracts/documents**: clause extraction (party/value/date/
  obligation/penalty/renewal/termination) is approvable only with a
  page/paragraph citation, confidence at/above the configured threshold and
  typed amount/date fields; deterministic version diff by clause key;
  contradiction detection (conflicting values, end before start, penalty
  above contract value); obligation alerts only from human-approved
  extractions inside the configured window.
- **AI-09 scheduling/resources/risk**: schedule proposal constraint checks
  (dependencies with lag, blackout days, unknown links — one breach fails);
  critical-path length and what-if delay on a copy (the approved plan is
  never mutated); resource overload and skill-gap conflicts; early warning
  only from cited signals with a probability range, never false precision
  and never an invented risk without a signal; root-cause output labelled
  hypothesis and ranked by cited evidence.
- **AI-10 finance/procurement/contractors**: budget/actual variance;
  three-way match (order/receipt/invoice) as a review proposal only;
  duplicate-invoice, price-out-of-range and possible split-order anomalies
  as review signals; weighted bid comparison as an explainable
  recommendation; contractor scorecard with versioned metric definitions
  and drill-down record ids. No automatic financial approval, purchase
  approval, payment or award exists in this module (`auto_approved`,
  `auto_paid`, `auto_awarded` are always false); separation of duties and
  human approval remain mandatory.

## Not in this carrier (documented missing, with its correct carrier)

- Live clause extraction from document text/OCR, document classification and
  record summarisation belong to the record-reader carriers (#3791/#3798)
  consuming OCR already on main; approval of extracted data belongs to the
  write-proposal carrier (#1811). This carrier only validates, diffs and
  alerts over extraction results.
- Field photos/maps/coverage (AI-08) do not belong to the PMO bundle; the
  deterministic evidence rules ride the report source-index carrier (#3928),
  and capture/field surfaces belong to the Connect/field carriers.
- Automation triggers for obligation alerts belong to the automation carrier
  (AI-05); this module only computes which approved obligations are due.
- Finance records, procurement registers and contractor master data stay in
  their existing modules; this module computes review signals over them and
  never moves money.
