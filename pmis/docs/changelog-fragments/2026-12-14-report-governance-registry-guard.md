# Report governance registry guard (9943)

- The `reports.source_index` (10321) and `reports.governance` (11711) settings keys are
  declared in the central settings registry by the new 9943 guard migration, because
  10321/11711 sort before 9639 in lexical migration order and `settings_registry` does
  not exist yet when they run.
- Web: `CertifiedBadge` and `ReportGovernancePanel` are exported from
  `ReportSourceIndex.tsx`, and the version mutation helper is a proper
  `useVersionMutation` hook.
