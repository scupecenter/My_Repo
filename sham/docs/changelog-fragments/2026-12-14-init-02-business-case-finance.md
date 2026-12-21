# INIT-02 Business Case finance limits (#3914)

Budget cap, contingency, approval limit, cost/benefit tolerance and
sensitivity assessment for the one Business Case in #3864, with
lead-Sponsor escalation before commitment and Executive/board stop on
budget-cap breach. Pure rules and tests; no migration, no new PR.
- Wired the INIT-02 assessor to `POST /pmo-baseline/plc-business-case-finance/assess` (strict schema, admin read, compute only, OpenAPI + door test); no write, no approval, silence never approves.
