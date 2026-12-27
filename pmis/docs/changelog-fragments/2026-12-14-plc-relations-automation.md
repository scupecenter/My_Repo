PLC relations/triggers/full-automation rules in #3916 (PLC-074..078,
PLC-081, PLC-084, PLC-085, PLC-087..100, PLC-102..105): typed relation
guards for report/search/notification/audit, AI/mobile/external,
sequence/workflow, document/contract/finance and resource/risk/QC/map;
loop prevention with causation depth and coalescing; draft, decision,
milestone/task, tolerance-hysteresis, revocation, sync and AI triggers;
full-automation draft creation, fill proposals, generation, approval
routing, gate readiness, follow-ups, anomaly detection, reschedule
scenarios and signed external sync; rule approval/activation staging,
high-risk approval requests, rate/cost limits and emergency stop. Pure
rule core with unit tests; one root event and no duplicates, AI
proposal/Diff/draft only, no external write in the first release,
expiry is never approval, approval never activates. Notification half
in #3889, Ask draft half in #3799. No new PR.
