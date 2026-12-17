# Offline conflict inbox completion (PLATREV-29, migration 9949)

- Settings: `ui.features` section `field_pwa` gains `conflict_*` keys (enabled off by
  default, auto-merge, manual fields, attachment fields, keep both, notify owner,
  retries and backoff), edited in Settings > Screens > Field mode with reason and audit.
- Field queue: the conflict inbox now reads the stored settings instead of a hardcoded
  on switch; while off it is not offered and nothing is overwritten. Attachment fields
  are badged in the panel; the resolution audit (choices, recovered and attachment
  fields, keep-both) and the owner-notify flag ride in the queued edit.
- Recovery: non-conflicting local fields are carried into the resolution instead of
  being dropped when a conflict field is resolved.
