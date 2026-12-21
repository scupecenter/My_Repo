PLC risk doors and surfaces in #3869: one door catalogue
(plc-risk-doors.ts) names the gate-assessment, realise-preview,
close-verification-preview, AI-proposal, external-read, export and
notification-emit doors with their PLC items, permissions, surfaces,
actor kinds and audit events; every door this wave is preview/read
only and writes nothing. Four API preview doors are wired into the
existing pmo-risk controller/service with current-permission
re-checks from the caller's risks regions and 422 refusals carrying
the rule reason, and are recorded in the OpenAPI contract. Full door
settings refuse unknown keys and keep AI, external-read, export,
sensitive-export and notification off by default; AI/Ask stays
proposal + diff + draft, external actors are read-only, and no door
writes outside the system. Surface rows carry project, PLC version,
stage and WBS package by reference with sensitive evidence masked
and residual risk visible; dashboard rows read blocking, overdue,
then excepted; mobile offline is encrypted expiring drafts/evidence
only; risk events are one deterministic contract event and #3889
owns notification sending. Unit tests cover doors, settings,
surfaces, events and mobile drafts, and the web risk helpers shape
the same rows without recomputing verdicts. No migration, no new PR;
writing SQL doors and screens follow in waves in the same carrier.
