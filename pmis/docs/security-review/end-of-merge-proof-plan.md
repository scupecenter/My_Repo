# End-of-merge proof plan (point 37) — plan only, nothing runs yet

Status: **plan only**. The full ZAP scan is deferred to the end of merging by decision; this document does
not run any scan, change any code or setting, or claim any result. Each item below is executed once, on the
complete merged system in the isolated environment, after the merge queue is finished, and its evidence is
recorded in the slot named here before the result is reported.

## Sequence

1. **Freeze the merged head.** Record the exact main head, migration count and contract version the proof
   runs against. Any later merge restarts the affected item only.
2. **ASVS.** Walk the ASVS 5.0.0 Level 3 map in this folder requirement by requirement on the merged code:
   applies / conditional / not applicable, with a code or test pointer per requirement and the evidence
   slot filled (pass, fail with finding, or not applicable with reason). No requirement stays
   "to verify in review" at the end.
3. **ZAP.** On the isolated copy only (never a private network): baseline scan, API scan from
   `contracts/openapi.yaml`, then the full active scan, per the ZAP plan in this folder. Record alerts by
   risk (High/Medium/Low/Info); every High and Medium is fixed in an existing carrier or accepted in
   writing with a reason; re-scan the fixed head to prove closure.
4. **Dependency-Check.** Scan the merged dependency tree (API and web) for known vulnerabilities; record
   the report, fix or upgrade what is reachable, and record accepted exceptions with reasons and expiry.
5. **Restore drill.** Take a fresh backup of the isolated merged system, restore it into a clean
   environment, and prove: login, one record read per register family, settings intact, audit log intact,
   and the restore duration. A backup that has not been restored is not evidence.
6. **P95.** Measure response-time percentiles (P50/P95/P99) on the merged system for the agreed key
   journeys (login, dashboard, site list, register list, report run) under the agreed data volume; record
   the numbers against the agreed thresholds and file any breach as a finding with its slowest query.

## Evidence and exit

- One evidence record per item: date, exact head, tool and version, command or procedure, result summary,
  findings with severity, fix carrier and head, re-check result.
- Exit when: ASVS slots all filled, ZAP High/Medium zero or accepted in writing, Dependency-Check clean or
  accepted in writing, restore drill passed, P95 within thresholds or breaches filed and accepted.
- Until then this point stays **planned, not executed**; the Drive copy of the documentation (point 38)
  follows only after these fixes and proofs are documented.
