# PLC governance settings wiring (PLC-063..068)

The PLC responsibility matrix and decision policy gain their stored-settings
surface in carrier #3914: `pmo.plc.governance` (migration 9923 extended in
place, mirror byte-identical, off by default) with admin save by reason and
version, audited, and locked matrix rows that are never removed or loosened.
`GET/POST /pmo-baseline/plc-governance/settings` and compute-only
`POST /pmo-baseline/plc-governance/assess` read the stored matrix and policy
only — quorum, majority, veto, abstention, absence, separation, conflict,
delegation, alternate, revocation and graded escalation where a timeout
escalates and never approves. Settings > Baseline card in Arabic and
English, OpenAPI, spec and pure-rule tests included. No new PR, no closure,
no force, no new table or permission key.
