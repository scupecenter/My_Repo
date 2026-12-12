## Field defaults, per user and per project

### إضافة
- One of my record templates can be the default for its register: it fills a new form on its own (an explicit template always wins, and the fill never overwrites what I already typed).
- A program-level default per register, set by a System Admin from a template's values; it fills the form when I have no personal default.
- The interface features setting gains the section `field_defaults` (on by default) in Settings > Screens > Interface.

### تعديل
- Hiding a template revokes its default. Asking for a default on someone else's template answers 404. Every default switch is audited.

### مفتوح
- Per-project scoping of the project default (by project_id) is deferred to when the PMO projects table lands; until then the project default is one per register for the whole program.
