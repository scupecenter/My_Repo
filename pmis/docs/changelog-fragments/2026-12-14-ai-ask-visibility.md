# One Ask entry, panel and shortcut + settings registry ai reader (9940)

Ask visibility is implemented to Ahmed's criterion as ONE entry, ONE panel and ONE shortcut,
unified with the Ask experience already on main: wide screens get a fixed header entry with a
contextual panel (no floating button over tables, forms or maps); mobile, Connect and field get
a restricted navigation entry (bottom tab bar, or the menu drawer while no tab bar shows) with
a bottom panel; the contextual bar, command palette and "Ask about this record" open that same
panel with their visible context. Settings > Ask controls show/hide, header position, panel
size, the one keyboard shortcut (default Ctrl+Shift+K) and excluded surfaces
(`ask.features.experience.visibility`, migration 9940, beside the per-surface experience
switches), gated by the caller's `ai` view role permission and membership (region) scope.
`ai.config.ask` holds model tuning only. `GET /ai/ask/availability` reports whether the
independent Ask module is present; while it is absent no Ask entry is shown, so nothing shown
fails with 503. Questions run through the one panel and `POST /ask` with context, history and
Connect threads — no parallel answer door. The settings-registry ai reader migration is
renumbered 9940 (mirror `db/sql/9940_settings_registry_ai_reader.sql`) because 9659 is taken on
main by the Connect registry keys. The side-menu Ask entry, its command-palette entry and the full `/ask` page share that same gate, so `show=false`, an excluded surface, or a missing `ai` view permission/membership scope leaves no Ask entry or page experience.
