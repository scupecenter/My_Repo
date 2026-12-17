# Assign dialog team labels and status-update team preselect (review items 30.2/30.3)

Approved in the consolidated 30-item review (owner's written yes 2026-12-01 17:58, relayed by the coordinator). No migration, no contract change; stacked on the B7 branch (the StatusUpdateTeam catalogue lives there).

- 30.2: the Assign dialog's team select still offers exactly the TeamKind values the server validates (cw/te/both/none - extra catalogue codes are never offered, since bulk assign validates the enum), but cw/te take their labels from the StatusUpdateTeam catalogue (Settings > Registers > Lists), so an admin rename shows here too. both/none keep their fixed i18n labels.
- 30.3: new Settings > Interface option `team_preselect`, OFF by default. When on, a new team status update starts on the poster's own team: the first active assignment team of the signed-in user (GET /me assignments), skipping none/both. The choice stays editable; editing an existing update never changes its team.
- Nothing is written automatically; the preselect only fills the form's initial value.

Rollout: display and form defaults only; the switch is off until a person turns it on; no data or permission change.
