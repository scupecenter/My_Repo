# Link-trigger proposal loop closed (99964)

Applying a link-trigger proposal now emits exactly one deduped automation
event (`link_trigger.proposal_applied`) through the one Outbox door, with
the origin/correlation envelope the echo guard uses. The proposal itself,
its Link proposals inbox, its steering mirror (9919) and the new-version
apply are unchanged; a dismissed proposal emits nothing and a second run
proposes nothing again.
