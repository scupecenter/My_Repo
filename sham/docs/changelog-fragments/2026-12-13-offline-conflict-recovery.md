# Mobile offline conflict recovery

- Field-level conflict recovery (`mobile.offline_conflict_recovery`, off by default): a three-way merge (base / local / server) for a queued offline edit whose server version moved on. Fields only one side changed recover onto the current server version when an admin enables automatic merge; fields both sides changed, and admin-listed manual fields, hold the whole edit for manual review with both values kept. One exponential retry schedule with a cap replaces guessing.
- The outbox, senders and attention queue are unchanged: a conflict still needs attention there and nothing is overwritten. The whole-record conflict rule stays with the Connect Mobile contract; approvals remain online-only and never enter recovery.
- Complete settings: an admin only chooses, activates and adds data. While off, every conflict is manual review, exactly as before.
- Completion: conflict inbox item (same shape on mobile and web) with per-field keep-mine / keep-theirs / merge resolution on the current server version, attachment fields held with both versions kept, and resolution audit plus owner notification in the result; a missing choice holds the whole edit.
