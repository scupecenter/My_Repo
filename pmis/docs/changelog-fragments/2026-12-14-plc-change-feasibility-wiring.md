# PLC change/feasibility stored-settings wiring (PLC-072/073)

The PLC change and feasibility rules in #3915 gain their stored
settings and compute-only assess door: plc_* keys inside the
change_control section of the pmo-features settings document
(migration 9690 expanded in place, mirror byte-identical), off by
default with a kill switch and eight locked guards the SQL writer
refuses to relax. GET /pmo-features/plc-change/settings and POST
/pmo-features/plc-change/assess read the stored settings only;
nothing is written and no baseline is created by the assess door.
Settings toggles (Arabic/English), mocks, OpenAPI and pure-rule tests
included. No completion claim.
