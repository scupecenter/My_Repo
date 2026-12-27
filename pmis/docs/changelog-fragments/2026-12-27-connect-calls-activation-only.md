Connect calls are activation-only from Settings (999569, packages 35/42): the
embedded LiveKit/coturn mode and its installer-generated keys are removed, so
no LIVEKIT_*/TURN_* environment value is read. The external LiveKit URL, API
key, sealed secret and optional TURN address/secret are entered on
Settings > Connect > Calls, tested live (draft or stored) with the proof
bound to the exact configuration fingerprint, and only then enabled.
Complete delete wipes the configuration, both sealed secrets and the proof,
turns calls off and expires pending invitations. Call lifecycle events go
through the one automation_event_outbox with IDs-only subjects.
