PLC notification contract in #3889 (notification half of PLC-074/088/
097/104): one notification per recipient + root event + channel +
template with a deterministic dedupe key, escalation only as a new
root event after its SLA, critical immediate and noise grouped. Pure
contract with unit tests; the PLC core/automation rules live in #3916.
No new PR.
