# AI write HITL lock (#1775)

Owner decision 2027-01-02: the AI proposes a draft and a human approves,
always. Migration 202701021330 locks `approval_required=true` for every
AI-write scope in the gate, the admin settings door, stored config and
pending proposals; the Settings checkbox is shown checked and disabled.
