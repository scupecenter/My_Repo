# PMI uncertainty simulation (topic 12, migration 12113)

Dry consumer of the baseline/scenario identity and tolerance settings:
three-point PERT, seeded Monte Carlo (triangular or beta-PERT, correlation
groups share a common shock), sensitivity ranking, contingency at the
chosen confidence, probability within target. Drivers reference their
owning task/stage/change/risk records — no parallel schedule store.
The simulation writes nothing: `baseline_changed: false`; adopting a
result goes through the existing change/tolerance decision doors.
Settings `pmo.pmi_uncertainty`, off by default:
`GET/POST /pmo-baseline/pmi-uncertainty/settings`,
`POST /pmo-baseline/pmi-uncertainty/simulate`.
