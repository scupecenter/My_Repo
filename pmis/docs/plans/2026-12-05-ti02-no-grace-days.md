# TI-02: drop the 14-day grace from the spec

Finding: the spec of story TI-02 (`docs/spec/stories-templates-and-import.md`) said a superseded template version is still accepted for 14 days (configurable). The code never had that: it applies decision D112, option c (`apps/api/src/templates/import.service.ts`, `compat()` in `templates.service.ts`). ADR 0005 section 4.4 already says there is no grace period.

Decision (audit decisions list, row 20): drop the 14-day grace from the spec. D112 stays.

Change: one spec line replaced by the decided rule. Documents only: no code, no migration, no setting, no permission key.

Check: `git grep -n "14 days\|14-day" docs/spec/stories-templates-and-import.md` finds nothing; the story text now matches `import.service.ts` and ADR 0005.
