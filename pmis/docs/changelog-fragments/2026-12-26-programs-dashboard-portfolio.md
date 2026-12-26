# Programs part 2 — dashboard, portfolio, steering scope (999760)

Optional programs above projects get a rollup-only dashboard on the one
dashboard engine, a leadership portfolio screen (programs beside
standalone projects with no `pmo_programme_projects` link row, totals counting every
project once), shared platform services on `program_id` scope under
FORCE RLS (AI/Ask `can_execute=false`), and steering escalation with
`scope_type='program'` + `program_id` into the existing steering
committee (12340) routed by the authority matrix (12705). Consumes the
part 1 core (#4487: `pmo_programmes`, `pmo_programme_projects`,
positions); until unioned in, endpoints answer 404 naming the missing
core. Arabic/English UI at `/programs`, OpenAPI and mocks included.
