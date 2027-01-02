# External channels in Connect (guests by email)

## Added

- A new external channel opened from the New channel button: the channel accommodates guests from outside the system invited by email, and is marked with a globe icon in the list and a badge in its header with an "External channel" banner reminding everyone that guests see everything written in it.
- Invitation from the Guests tab inside the channel: email only, and the invitee receives an acceptance link that opens a public page where they choose their display name and password, creating a limited guest account that sees only that channel, with the New conversation and New channel buttons hidden from them.
- The guest respects the house rules: they never start private conversations even if open messaging is enabled, they enter no channel other than their own, and their session expires after the period set by the admin, after which they need a new link.
- Full management from the same tab: invite, withdraw an invitation before it is accepted, and remove a guest after they accept; every decision is documented with its reason.
- Email bridge: a guest's reply to a message they receive by email returns to the channel as an ordinary message under their name, through a public receiving door that does not reveal the reason for a rejection.
- All of this sits behind a new switch in Settings > Connect > External channels, disabled by default: activation, the roles allowed to invite, guest session duration, email bridge activation, digest frequency, and the guest limit per channel. Every change is documented with its reason.

## Security

- The invitation link is stored only as a hash in the database, and a used, withdrawn, or expired link answers "The link is invalid", a single answer that does not distinguish between the reasons.
- The guest account is limited in rights from its creation: the general session lock passes it only to its channel, and the `msg_can_start` door prevents it from starting any private conversation.
- All guest and invitation tables are under mandatory RLS, and reading goes through the participation right in the channel itself.
