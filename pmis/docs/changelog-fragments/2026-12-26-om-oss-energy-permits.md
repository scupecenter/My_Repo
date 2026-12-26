# O&M OSS/energy + permits/PTW/windows (999751/999752)

Items 18/36/43/44/48/49/50 inside carrier #4463: OSS/NMS alarm storm dedupe
into om_noc_events, one telemetry readings table, fuel Warehouse link,
energy summary, lease/permit obligations, PTW/LOTO guards, maintenance
windows/change freeze. Settings OFF by default, FORCE RLS, FK RESTRICT,
Outbox dedupe, can_execute=false.
Predictive degradation proposals and #977/#3106 ticket fields folded in;
permit/freeze gates enforced by triggers on planned work and PAC readiness.
