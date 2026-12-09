# Plan: SLA re-point (contract 0.15.2793)

1. API: `sla.controller.ts` POST `settings/sla-rules/repoint`; `sla.service.ts` `repoint` (closed zod body, `sla_rules` edit pre-check,
   door call, P0001 "both rules" mapped to 422, the rest through `mapDbError`). openapi path + `SlaRepointBody`/`SlaRepointResult`,
   `schema.d.ts` regenerated.
2. Web: `SlaRuleAdmin.tsx` gains a Re-point column (button disabled with no open tasks or no second rule of the task), a FormDialog
   (target rule of the same task, reason), success line "Moved N open tasks.".
3. Mocks: GET `/settings/sla-rules` adds one earlier-version row of the first task; POST repoint moves the mock counts
   (`slaRepointCounts`, reset by `resetWorkflowEditorMock`); realApi line added.
4. Tests: `SlaRuleAdmin.test.tsx` re-point flow; `apps/api/test/sla-repoint.test.ts` (CI) refusals + a real move through a published
   second version.
5. Docs: this plan, `docs/spec/sla-repoint.md`, changelog fragment, HANDOVER row, relations-map line.
