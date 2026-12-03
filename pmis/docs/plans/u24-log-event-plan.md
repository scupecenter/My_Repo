# U-24 plan
1. Migration 4812: `log_event`, `log_streams` (done here).
2. Gate writers call `log_event('gate', ...)` next to their own insert (own change, parity test against the gate tables).
3. One reader and export over `log_streams()` (own change).
4. Optional back-fill of gate history into `audit_log` (own change, needs its own review because it touches the chain).
