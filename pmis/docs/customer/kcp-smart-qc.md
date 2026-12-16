# Quality control points (KCP / Smart QC)

In Settings > Screens > Field forms, mark a checklist item as a KCP or
Smart QC control point and choose its severity, what happens when it
fails (a Snag, an NCR, or both), and whether it blocks acceptance.
For a Snag choose its type code and stream (CW or TE); for an NCR
choose its stage and how many days until its target date.

A point may be optional (never a critical one), may take a measurement
with acceptance limits, and may require a comment when it fails. The
form settings also carry a sampling rate and acceptance limits.

In Field mode the engineer answers every required point pass or fail,
enters the measurement and comment, and takes its photo — the photo is
required for every answered point. The form can be filled offline and
is sent when the connection returns.

A second person with the Quality approve right then approves, rejects
or sends each point back for rework — in Field mode, under the sent forms
of the site, where each point shows its result, its photo evidence and
its Snag/NCR links; the person who filled the form
cannot approve it, and a failed point cannot be approved. The moment
a point fails, its Snag and/or NCR record is created automatically and
linked from the point, and the Quality team is notified — nothing is
left to raise by hand, and sending the same form again creates nothing
twice. The site QC report and the Dashboard quality card show pass
rates, critical failures, points still waiting for a decision, and how
many Snags and NCRs were created at failure.
