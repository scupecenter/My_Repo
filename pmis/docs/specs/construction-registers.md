# Construction registers

Migration 9936, stacked on the template gallery (8074). Five registers on the generic framework,
no grant seeded (off until an admin grants the modules): delay recovery plans, construction claims,
extension of time (EOT), HSE actions, and final account and handover. Permits/HSE, incidents,
as-built and meetings already exist and are not rebuilt; the as-built register gains verification,
redline, survey and handover-package fields.

- Settings group `construction`: EOT and claim notice periods, the HSE action due period, and
  whether closing a final account requires the final value, handover certificate and as-built
  reference. The rules trigger enforces notice deadlines, date order, non-negative amounts/days,
  and HSE closure completeness.
- Starter gallery entries for the EOT notice, claim notice, delay recovery plan, HSE action and
  final account, plus the prompt/letter/minutes/common-mistakes guide in
  `docs/customer/construction-prompts-letters-guide.md`.
- Upload/download templates, nav entries, permission modules and data-reset parts follow the
  register pattern.
