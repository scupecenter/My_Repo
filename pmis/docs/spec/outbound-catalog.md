# Outbound catalog completion and default mail kinds

Migration 8102 completes the outbound webhook/email event catalog on the
existing engine (no new queue, signing or log): `record_rejected` and
`gate_passed` join `expiry_radar` (1575), `snag_raised` (1601) and the
earlier kinds. A destination chooses them in Settings > Integrations >
Outbound like any other kind; a destination that lists none of them
receives nothing.

`record_rejected` is emitted by the existing register-record trigger when
a record moves into the rejected state. Gates are computed
(`gate_eval`) with no stored transition today, so `gate_passed` is in the
catalog for destinations to choose, and its emit point lands with a
stored gate event.

Default email kinds: `mail.notification_kinds` is seeded with the
recommended kinds of the mail catalogue while it is still the untouched
empty default. An admin-edited list is never overwritten, and a System
Admin may change or clear it in Settings at any time.

Nothing is activated by this change: outbound sending and mail sending
stay off until an admin turns them on.
