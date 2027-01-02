# PLC tolerance settings wiring (PLC-069, PLC-070, PLC-071) in #3914

Stored settings `pmo.plc.tolerance` (migration 9923 extended in place,
mirror byte-identical, off by default): tolerance caps per dimension
(time, cost, scope, quality, benefit, risk) and level with source,
absolute and/or relative form, unit and locked flag; admin save with
reason, version and audit; a locked cap already stored can never be
removed or loosened and the refusal names its source.

`GET/POST /pmo-baseline/plc-tolerance/settings` and compute-only
`POST /pmo-baseline/plc-tolerance/assess`: narrowest cap wins, a
forecast breach escalates before commitment, an actual breach stops
increasing it, cumulative anti-splitting inside the stored window, and
a variance record that opens a decision without rewriting the
baseline. Caps, escalation target and window come from the stored
settings only, never from the request body; disabled settings or a
dimension with no stored cap refuse (safe default closed). Settings >
Baseline card in Arabic and English; OpenAPI and pure-rule tests
included. No new PR, no closure, no force. No completion claim:
mobile surface, the decision record door, checking, exact-head audit
and merging remain owed; PLC acceptance stays 0/72.
