## 2026-12-11: The project data-reset test runs alone after the suite
**Changed**
- The project data-reset test (`settings-data-reset.test.ts`) now runs alone after the suite (`npm run test:reset`), like the dashboard performance test: its runs put the process in maintenance mode, and under the full parallel run load the tests publishing after a run received 503 instead of the expected state. And a second simultaneous start now accepts 503 as a correct refusal alongside 409 and 412.
