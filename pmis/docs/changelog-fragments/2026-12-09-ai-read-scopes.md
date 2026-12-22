## 9592 — AI read scopes

### Added
- One read right per kind of data: `ai_read.sites`, `tasks`, `registers`, `documents`, `companies`, `warehouse`, `reports`, `dashboards` (view only, held by no role by default). The AI reads a kind of data only while the mode is not off and the person holds the `ai` right and the scope right. Row security and field masks are unchanged. Functions `ai_read_scopes()` and `ai_can_read(scope)`. No new table.
