# Exception and benefit (PMO8-20261214-04)

Manage-by-exception over the benefits register: a forecast breach of any
agreed tolerance (time, cost, scope, quality, risk, benefit) escalates to
stage, project or board level by breach size and requires a complete
exception report (cause, impact, at least two options, recommendation,
benefit impact, decision date). A benefit shortfall warns at the configured
warn line and becomes an exception at the exception line, owned by the
benefit owner. Reporting is on by default; nothing auto-approves — the
report proposes and a human decides. Pure rules in
`pmo-benefits/exception-benefit.rules.ts`, covered by
`test/pmo-exception-benefit.test.ts`.

Business-case single ownership (PMO8-20261214-05): this carrier
(`pmo-benefits/business-case.rules.ts`) is the sole writer/owner of the
business case, benefits leakage and PIR; other carriers consume it
read-only. The ownership registry lives in the governance carrier
(`pmo-governance/ownership.rules.ts`).
