# Review backlog: historical snapshot (2026-11-28)

> **Historical snapshot, not a current work list.** This file preserves the review backlog exactly as it stood on 2026-11-28 (items N-001 to N-109). Its statuses, related PRs and holds are stale: many items have since been built, superseded or dropped. Do not use it to decide or check current work, and do not update its rows; current work is tracked in the open PR list and the current plans.

As recorded on 2026-11-28, the items below were in build scope. Rules recorded at the time: reuse an existing page or mechanism before adding a new one, everything configurable in Settings, additive migrations only, hide never delete, no permission widening. Every PR lists the places it covers and excludes and its connections to existing records.

Class, as recorded then: REUSE (extend what exists), REWORK (change an existing behaviour), NEW. Status, as recorded then: Not Done, Partial (part exists, see the PR column). Hold, as recorded then: waiting for an owner decision or a security review.

| ID | Item | Class | Area | Settings location | Status | Related PR | Hold |
|---|---|---|---|---|---|---|---|
| N-001 | Fix 500 on GET /dashboard/ops | REWORK | Dashboard API | none (bug) | Not Done | #324, #480, #510 |  |
| N-002 | Menu badges: light count-only endpoint | REWORK | Navigation / API | Screens > Interface (badge refresh seconds) | Not Done |  |  |
| N-003 | Skeleton instead of "Loading..." text | REUSE | Dashboard, Site page | none | Partial | #611, #653 |  |
| N-004 | Hide "vs plan" numbers when there is no plan | REWORK | Dashboard | none | Not Done |  |  |
| N-005 | Explain the "Locked" column in Site Master | REWORK | Site Master | none | Not Done |  |  |
| N-006 | Site page: three stacked cards into one strip | REWORK | Site page | none | Not Done |  |  |
| N-007 | Site timeline widget: bars with duration | REUSE | Site page | Screens > Records | Partial | #588, #590 |  |
| N-008 | Approvals badge shows real number beyond 99+ | REWORK | Navigation | none | Not Done |  |  |
| N-009 | Dark mode follows device | REWORK | Appearance | Identity & themes (theme: system) | Not Done |  |  |
| N-010 | Replace window.prompt in SiteSnags | REUSE | Quality | none | Not Done | #652 |  |
| N-011 | Toast on silent download / preference save failures | REUSE | Library, Shell | none | Not Done | #500, #600, #632 |  |
| N-012 | One digit/date format helper | REWORK | Consistency | Screens > Interface (digit set, date format) | Not Done | #566 |  |
| N-013 | Named z-index layers | REWORK | UI | none | Not Done |  |  |
| N-014 | Raise 10-11px text in Site Master grid and Gantt | REWORK | UI | Identity & themes (text size exists) | Not Done |  |  |
| N-015 | Cairo font 500/600 weights | REWORK | UI | none | Not Done |  |  |
| N-016 | Lint rule: buttons need type | REWORK | Quality | none | Not Done |  |  |
| N-017 | Empty/loading state on 6 pages | REUSE | UI | none | Not Done |  |  |
| N-018 | Move 8 custom dialogs onto FormDialog | REWORK | UI | none | Not Done |  |  |
| N-019 | Merge 3 table implementations on TableKit | REWORK | Tables | none | Not Done | #619 |  |
| N-020 | Route-level code splitting | REWORK | Performance | none | Not Done |  |  |
| N-021 | Bundle size budget in CI | NEW | Performance / CI | none (CI) | Not Done | #688 |  |
| N-022 | Virtualize long lists | REUSE | Performance | none | Partial |  |  |
| N-023 | Remove N+1 and unbounded findMany | REWORK | API | Data > Imports / ops-limits (limits) | Not Done |  |  |
| N-024 | Single poller / counters endpoint, pause when hidden | REWORK | Performance | Screens > Interface | Not Done |  |  |
| N-025 | Split Dashboard.tsx behind a card registry | REWORK | Code health | none | Not Done |  |  |
| N-026 | Merge order for the 14 Dashboard PRs | REWORK | Process | none | Not Done | #324, #446, #452, #474, #510, #577, #591, #597, #605, #613, #663, #683, #685, #687 |  |
| N-027 | Changelog fragment per PR | REWORK | Process | none | Not Done |  |  |
| N-028 | API build memory on small machines | REWORK | Ops | none | Not Done |  |  |
| N-029 | Duplicate "Type" column in Permits & HSE register | REWORK | Registers | Registers > Register columns | Not Done |  |  |
| N-030 | Register-link save API: symmetric shape | REWORK | API | none | Not Done | #511, #516 |  |
| N-031 | Console 404s for /me/drafts/form.viewpref.* | REWORK | Web/API | none | Not Done |  |  |
| N-032 | Language button: full word | REWORK | Shell | none | Not Done |  |  |
| N-033 | First-run red banner: calmer wording | REWORK | Settings | Workflow > SLA and time | Not Done | #682 |  |
| N-034 | Dashboard with no sites: correct message | REWORK | Dashboard | none | Not Done |  |  |
| N-035 | Treemap labels cut on small tiles | REWORK | Dashboard | none | Not Done | #667 |  |
| N-036 | min-width tables and RTL fixed widths | REWORK | UI | none | Not Done |  |  |
| N-037 | Three Arabic strings in Latin script | REWORK | i18n | none | Not Done | #628 |  |
| N-038 | Show upload limit and allowed types in the upload dialog | REUSE | Library | Documents > Document types / Media | Not Done |  |  |
| N-039 | Create document slots when seeding sites | REWORK | Seed / test data | none | Not Done | #626 |  |
| N-040 | Effective-access view per user | NEW | Access | Access > Users and roles | Not Done |  |  |
| N-041 | Role list: meaning and counts | REWORK | Access | Access > Users and roles | Not Done |  |  |
| N-042 | Role dialog split into tabs | REWORK | Access | Access > Users and roles | Not Done |  |  |
| N-043 | Permission profile grid helpers | REWORK | Access | Access > permission profiles | Not Done |  |  |
| N-044 | Region default for field roles | REWORK | Access | Access > Users and roles | Not Done |  |  |
| N-045 | Eight modules nobody can open: warning and one-click grant | NEW | Access | Access | Partial | #498, #682 |  |
| N-046 | Duplicate role / profile and assignment templates | REWORK | Access | Access > assignments | Not Done |  |  |
| N-047 | "How access works" panel and "Why can't X see Y" | REWORK | Access | Access | Not Done |  |  |
| N-048 | Temporary password: copy button and note | REWORK | Access | Access | Not Done |  |  |
| N-049 | Preview before applying profile edits that affect many | REUSE | Access | Access > permission profiles | Not Done |  |  |
| N-050 | View-only roles: hide security-related settings pages | REWORK | Settings / Access | Access and Security | Not Done |  | hold |
| N-051 | Settings: Basic / Advanced mode | NEW | Settings | Screens > Interface | Not Done | #676, #678 |  |
| N-052 | Settings: "changed from default" marker and reset | NEW | Settings | All tabs (shared control) | Not Done | #494 |  |
| N-053 | Code splitting plan and bundle budget | REWORK | Performance | none | Not Done |  |  |
| N-054 | Spreadsheet behaviour: copy/paste range, fill-down, paste from Excel | REUSE | Tables | Screens > Tables (Display) | Partial | #573, #583, #619 |  |
| N-055 | Merge Dashboard PRs then split | REWORK | Code health | none | Not Done |  |  |
| N-056 | Time tracking: timer and weekly timesheet | NEW | Delivery | Workflow > new section "Time tracking" | Partial | #589, #668 |  |
| N-057 | Gantt editing: drag/resize bars, dependencies | REUSE | Planning | Workflow > Sequence | Partial | #588, #590, #596 |  |
| N-058 | Find and replace with preview | NEW | Tables | Screens > Tables (Display) | Not Done |  |  |
| N-059 | Select all N matching rows | REWORK | Tables | Screens > Tables (Display) | Not Done | #573 |  |
| N-060 | Native digit/date format policy | REWORK | Consistency | Screens > Interface | Not Done |  |  |
| N-061 | Calendar week/day/agenda views and drag to reschedule | REUSE | Calendar | SLA and time > Calendar / Screens > Records | Not Done |  |  |
| N-062 | Comment threads on cells and records | NEW | Collaboration | Notifications > Notification policy | Not Done |  |  |
| N-063 | Notification channels: WhatsApp/SMS/Telegram, per-record snooze | NEW | Notifications | Notifications > Outbound | Not Done | #496, #563, #662, #669, #670 |  |
| N-064 | Email-in: create record or comment by email | NEW | Integrations | Notifications > Outbound (new section) | Not Done |  |  |
| N-065 | Single sign-on (OIDC/SAML/LDAP) | NEW | Admin | Security > new section Sign-in providers | Not Done |  | hold |
| N-066 | Period compare and global filter bar | NEW | Dashboard | Screens > Dashboard | Partial | #577, #613 |  |
| N-067 | Task and checklist templates per stage | REUSE | Forms | Documents > Form templates / Workflow editor | Partial | #682 |  |
| N-068 | Navigation gadgets: collapse/expand all, back to top, focus mode, toggle bar | REUSE | Navigation | Screens > Interface | Partial | #446, #452 |  |
| N-069 | Skip link and screen-reader announcements | NEW | Accessibility | Screens > Interface | Not Done |  |  |
| N-070 | Move hardcoded values into Settings | REWORK | Settings | Registers > Lists, Data, Workflow, Screens | Partial | #371, #441, #448, #456 |  |
| N-071 | Peek panel and row keyboard set (j/k) | NEW | Tables | Screens > Interface | Not Done |  |  |
| N-072 | Expand row inline | NEW | Tables | Screens > Tables (Display) | Not Done | #586 |  |
| N-073 | Share site summary to WhatsApp | NEW | Field | Notifications > Outbound | Not Done |  |  |
| N-074 | Before/after photo slider | NEW | Quality | Screens > Records | Not Done | #600 |  |
| N-075 | Field visit checklists with a photo per item | REUSE | Field | Documents > Form templates | Partial | #599 |  |
| N-076 | "My day" strip on Home | NEW | Home | Screens > Interface | Partial | #673 |  |
| N-077 | Editable risk matrix | NEW | Risks | Workflow | Partial |  |  |
| N-078 | Weather and access window note | NEW | Field | Screens > Map | Not Done |  |  |
| N-079 | Saved filters as pills | REWORK | Filters | Screens > Records | Not Done |  |  |
| N-080 | Bulk-edit undo history panel | REWORK | Tables | Screens > Tables (Display) | Partial | #579 |  |
| N-081 | Team visit route planner | NEW | Field | Screens > Map | Not Done | #687 |  |
| N-082 | Per-user home screen | NEW | Profile | Screens > Interface | Not Done |  |  |
| N-083 | Tables: multi-sort, row height/wrap, arrow-key navigation, pin rows | NEW | Tables | Screens > Tables (Display) | Not Done |  |  |
| N-084 | Forms: conditional fields, wizard, rich text | NEW | Forms | Registers > Custom registers / Form templates | Not Done |  |  |
| N-085 | Kanban: collapse column, quick add, cover image, column totals | NEW | Boards | Workflow > Board WIP limits | Not Done | #565 |  |
| N-086 | Gantt: export PNG/PDF, zoom levels, milestones, auto-reschedule | NEW | Planning | Workflow > Sequence | Not Done | #590 |  |
| N-087 | Calendar: two-way sync, team overlay | NEW | Calendar | SLA and time > Calendar | Partial | #520 |  |
| N-088 | Dashboard: drill-through, chart notes, card PDF | NEW | Dashboard | Screens > Dashboard | Not Done | #610 |  |
| N-089 | Filters: by related-record fields, recent filters, view folders | NEW | Filters | Screens > Records | Not Done |  |  |
| N-090 | Search: attachment OCR and typo tolerance | NEW | Search | Documents > Search index | Not Done |  |  |
| N-091 | Notifications: per-user rules | NEW | Notifications | Notifications | Not Done | #575 |  |
| N-092 | Security: why-can-see explainer, view-as, access review, who-viewed log | NEW | Security | Access and Security | Not Done |  | hold |
| N-093 | Mobile: bottom tab bar, photo upload auto-retry | NEW | Mobile | Screens > Field mode | Partial | #414 |  |
| N-094 | Integrations: Slack/Teams, SMS, Google/Outlook calendar, map deep link | NEW | Integrations | Notifications > Outbound | Partial |  |  |
| N-095 | Admin: training mode, health page, maintenance banner, config diff | NEW | Admin | Data (new sections) | Not Done | #678 |  |
| N-096 | Platform items: roadmap, dependency network, resource levelling, wiki, link previews, slash commands, whiteboard, comment replies, @groups | NEW | Platform | Documents / Screens | Not Done |  |  |
| N-097 | claim a task from an open pool | NEW | Work orders | Workflow > Workflow editor | Not Done |  |  |
| N-098 | smart dispatch suggestion | REWORK | Work orders | Workflow | Partial | #589, #602 |  |
| N-099 | nearest sites and distance in Field mode | NEW | Field | Screens > Field mode | Not Done |  |  |
| N-100 | mandatory photo/video checkpoints per task type | REWORK | Quality | Documents > Form templates | Partial | #500 |  |
| N-101 | material gate in/out log and demand from the plan | REWORK | Warehouse | Registers > Lists | Not Done | #443, #495 |  |
| N-102 | plan accuracy KPI | REWORK | Dashboard | SLA and time > Weights | Not Done | #596 |  |
| N-103 | live field status | REWORK | Field | Security | Partial | #606 | hold |
| N-104 | Login screen: layout and info panel | REUSE | Login | Screens > Login page | Not Done | #562 |  |
| N-105 | Login screen: background images and overlay | REUSE | Login | Screens > Login page | Not Done |  |  |
| N-106 | Login screen: preview and reset | REUSE | Login | Screens > Login page | Not Done |  |  |
| N-107 | System maintenance message screen | REWORK | Login / System | Screens > Login page | Not Done |  |  |
| N-108 | Maintenance: who may still sign in | NEW | Access | Screens > Login page | Not Done |  | hold |
| N-109 | Regions managed in Lists | REUSE | Settings / Lists | Registers > Lists (list "Regions") | Not Done |  |  |

## Notes (as recorded on 2026-11-28)

- Duplicates inside the list, build once: N-053 with N-020 and N-021, N-055 with N-025 and N-026, N-060 with N-012.
- Items that edit Dashboard.tsx or App.tsx wait until the open PRs on those files merge.
- Hold items: N-050 (view-only visibility of settings pages, owner decision pending), N-065 (single sign-on), N-092 (security support tools), N-103 (live field status), N-108 (who may sign in while the system is frozen).
- Roles and permissions items N-040 to N-052 are in scope except N-050. N-044 default for field roles: all regions, each user region is assigned later in Roles and Permissions.

### Login and maintenance items (scope as recorded on 2026-11-28)

- N-104 Login screen: layout and info panel (REUSE): Extend the Login page settings (setting ui.login_page). Layout: single card or split screen, with the panel on the start or end side. Info panel: title, text and up to 4 bullets in English and Arabic. Render only; sign-in logic unchanged.
- N-105 Login screen: background images and overlay (REUSE): Up to 6 background images stored in the same image store as the workspace logo (same type and size rules, hide never delete). One transition setting (fade, slide or zoom) and one interval. Overlay colour from the existing accent palette plus one opacity value. Reduced motion follows the existing motion preference. The current animated graphic stays as an option.
- N-106 Login screen: preview and reset (REUSE): On the same Login page settings: a preview of the login shell (desktop and mobile, light and dark, English and Arabic) using the existing unsaved guard, and a reset to defaults through the normal save path with a reason.
- N-107 System maintenance message screen (REWORK): Reuse the login announcement of kind maintenance and the existing maintenance 503 answer. Add a frozen flag, an until time and a contact link to the Login page settings, plus a full-screen "system is frozen" page that reuses the login shell. Message and screen only.
- N-108 Maintenance: who may still sign in (NEW): Admin bypass and sign-in blocking while frozen. Security logic: on hold until reviewed.
- N-109 Regions managed in Lists (REUSE): Regions become a critical list in Registers > Lists: add, edit names (English and Arabic), reorder, hide. Hide only; refused while users, roles, sites, plans or vendors reference the region. Audit with reason. Permission checks keep reading the same region ids. "All regions" means the active list.
