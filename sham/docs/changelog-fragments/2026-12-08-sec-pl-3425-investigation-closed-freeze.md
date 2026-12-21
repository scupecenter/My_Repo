## Incident investigation: a closed investigation stays frozen (SEC-PL-3425)

### Fixed
- Migration 9344: the `incident_investigation_save` gate rejects a closed investigation (a repeated save used to rewrite the method, root cause, factors, timeline, owner and due date, keeping only the status), and a before-update trigger on `incident_investigations` rejects any change to a closed row whatever the writing side. No new table, policy, grant or permission key.
- The other SEC-PL-3425 items (rejecting a region delegate changing quorum policies and the public SLA rule, and the CAPA actions guard for a closed investigation) already exist in migration 9135.
