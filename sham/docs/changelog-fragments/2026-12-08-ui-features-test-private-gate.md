## test: the ui-features acceptance case no longer blocks gate G3 for other tests

### Change
- Test only. The ui-features acceptance test (1421) switched `acceptance.gate_requires_pass` on for gate G3 on the shared settings row, so calc-gates "CW Readiness stays closed" sometimes saw a third reason `acceptance_tests` when both ran in parallel CI workers. It now names a gate code no workflow has (`ZZ_UIF_TEST`). No product change.
