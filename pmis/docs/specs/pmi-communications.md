# PMI/PRINCE2 communications & engagement (topic 11, migration 12112)

Consumer of the one centralized notifications unit and the merged
Connect/Ask surfaces. Engagement quadrants mirror portfolio-insight
(10947); stakeholders arrive by reference from their owning register — no
parallel stakeholder store. Cadence per quadrant, acknowledgement for
manage-closely, fatigue cap, escalation only after SLA as a new root
event, and PLC dedupe (one message per recipient + root event + channel +
template) so a redelivered checkpoint/exception never messages twice.
Exception messages require a decision reference. Planning is dry;
dispatch sends in-app through NotificationCenterService.emit (policy,
quiet hours and personal layers govern), other channels stay with their
existing transports. Settings `notifications.pmi_communications`, off by
default: `GET/PUT /settings/pmi-communications`,
`POST /notifications/pmi-communications/plan|dispatch`.
