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
6. **P95 and k6 performance budgets.** Measure response-time percentiles (P50/P95/P99) on the merged system
   for the agreed key journeys (login, dashboard, site list, register list, report run) under the agreed
   data volume, driven by k6 load scenarios against the agreed performance budgets; record the numbers
   against the agreed thresholds and file any breach as a finding with its slowest query. Budgets are
   enforced only after a baseline from repeated runs exists; until then results are recorded, not waived.
7. **Visual gate.** Run the visual gate (`apps/web/e2e/visual-gate.spec.ts`, per `docs/spec/visual-gate.md`)
   on the merged system across all looks and widths, then enable reference-image comparison
   (`VISUAL_COMPARE=1`) with references generated on the CI browser and fonts; every new finding is fixed
   in an existing carrier or accepted in writing, and known-findings entries are burned down to zero or
   explicitly accepted.
8. **Email Reset gate.** Run the real password-reset flow (`tools/check-email-reset-flow.mjs`) against the
   live merged stack over real SMTP/IMAP with the dedicated test account: request, mail delivery, token
   confirm, old-password invalidation, single-use token, and restore of the original password. No mocks;
   no secret is printed or recorded in the evidence.

9. **SSO operational acceptance.** On the complete merged system, prove SSO from the settings screen only:
   enter provider data, run the connection test, activate, sign in and sign out, then deactivate and
   delete the provider configuration with no extra code. Cover OIDC, SAML and LDAP, multiple identity
   providers, Enforce SSO, account linking only with manager approval, the Identity page, single logout
   per identity provider, ACS provider binding, just-in-time provisioning by approved domain, and
   rejection of an already-linked account. Record pass/fail evidence per provider and per case; no secret
   is displayed, printed or recorded in the evidence.
10. **Fast Anything.** This point lives only here, with the other points of this plan. After merging and
    running the complete system, measure actual performance first; rank the slowest functions from that
    measurement, then change one cause at a time and re-measure: the result must stay exactly the same
    and be faster, or the change is reverted. No Rust rewrite except by an explicit decision.

## Evidence and exit

- One evidence record per item: date, exact head, tool and version, command or procedure, result summary,
  findings with severity, fix carrier and head, re-check result.
- Exit when: ASVS slots all filled, ZAP High/Medium zero or accepted in writing, Dependency-Check clean or
  accepted in writing, restore drill passed, P95/k6 within thresholds or breaches filed and accepted,
  visual gate green with reference comparison enabled or findings accepted in writing, the Email Reset
  gate passed on the live stack, SSO operational acceptance passed for OIDC, SAML and LDAP, and Fast
  Anything measured on the running merged system with every kept change proven same-result and faster.
- Until then this point stays **planned, not executed**; the Drive copy of the documentation (point 38)
  follows only after these fixes and proofs are documented.
