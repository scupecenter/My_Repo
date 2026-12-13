# Unified search completion and platform integration test matrix

- Unified search completion (`search.unified_completion`, off by default): required-corpus coverage by name (missing/disabled), admin Arabic/English synonym groups, and one cross-corpus merge with corpus weights, de-duplication and region scope enforced. The corpus registry, index doors and per-corpus ranking stay with the search engine.
- Platform integration test matrix (`platform.integration_test_matrix`, off by default): the one area x scenario definition of what every platform integration must prove — notifications, integrations hub, workflow orchestration, mobile offline, knowledge, unified search, data quality, settings, identity/access, documents, reports and Connect — with a coverage decision that names missing cells. The tests themselves stay in their carriers; this runs nothing.
- Complete settings for both: an admin only chooses, activates and adds data. While off, behaviour is exactly as before.
