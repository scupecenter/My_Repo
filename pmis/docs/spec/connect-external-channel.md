# Connect external channels (design; door OFF by default)

Status: **proposed, auto-adopted on landing** (owner standing rule of 2026-12-10). Stacked on the messaging base (0010/0011), the M1/M2 stack (2100/2110), and the adopted E2E trust model. An external channel is one Connect channel that reaches people outside the organization (a client, a vendor, a consultant) as invited guests, so the conversation stays in the PMIS instead of scattering across inboxes.

## What this adds
1. **External channel kind**: a channel flagged `is_external` at creation (irreversible). It is branded visibly external in the UI (a banner and a globe mark) so nobody pastes internal secrets into it by mistake.
2. **Guests by email**: a member with the channel's admin right invites an outside person by email. The guest accepts from a link, signs in (existing PMIS auth; a new guest gets a limited account), and sees exactly one thing: that channel. Guests never see the thread list, other channels, people search, or any module.
3. **Email bridge**: a guest who never opens the app still takes part by email: their replies post into the channel (attributed, plain text, attachments through the normal attachment path), and channel messages reach them as email digests. The inbound shape follows the existing inbound-mail conventions (token-address per channel, sender must match the invited email).
4. **Honest limits**: guests cannot start DMs, cannot @-mention (no people autocomplete), cannot see presence, and leave the channel (or are removed) without trace beyond the messages they wrote.

## Settings (everything configurable, OFF by default)
One guarded section `connect.features.external_channels` through the full settings door (edit right, all regions, reason, step-up, If-Match, audit):
- `enabled` (false): the master door. While off, no channel is external and no guest account is created.
- `allowed_inviter_roles` (channel admins): who may invite guests.
- `guest_session_days` (30, 1-365): guest session lifetime before re-sign-in.
- `email_bridge` (true): whether guests may take part by email.
- `digest_frequency` (`hourly`, or `immediate` / `daily`): how channel messages reach email-only guests.
- `max_guests_per_channel` (50, 1-500).

## Data and doors
- `channels` gains `is_external boolean not null default false`; channel participants mark guests (`is_guest`, `invited_email`). No new content table: guest messages are ordinary messages by a participant.
- New table `external_channel_invites` (`id`, `channel_id`, `email`, `token_hash`, `invited_by`, `accepted_at`, `revoked_at`): RLS ENABLE+FORCE, definer-only policy, KEEP row in data-reset.md, `pmis_reset_owner` grant, dual REVOKE lines.
- Doors (SECURITY DEFINER, owner `pmis_definer`, EXECUTE to the app roles): `msg_external_invite(p_channel, p_email)`, `msg_external_revoke(p_invite)`, and the accept path `msg_external_accept(p_token)` (creates/attaches the limited account and the participant row). Each refuses while the door is off, over the cap, on a non-external or archived channel, or by a non-admin. Guest message posting reuses `msg_reply`/`msg_start` with the guest's participant row (no new write door); the guest's visibility is the existing `msg_is_participant` scope. Audit: invite, accept, revoke, and remove are audit rows (`connect_external_invite`, `connect_external_accept`, `connect_external_revoke`) like every membership change.

## UI (web; Arabic RTL + English; every brand and dark mode)
- Creation toggle "قناة خارجية" / "External channel" with the irreversibility warning; the external banner and globe mark on the channel header and in the list.
- Members tab sections: members and guests, each guest with invited-email and state (invited/active); invite and revoke actions for admins.
- Guest view: the channel only, with the same composer, attachments, reactions and pins; every brand and RTL correct.
- Keyboard and screen-reader paths complete; empty/loading/error states via `States.tsx`.

## Notifications
Guests on the email bridge receive digests per `digest_frequency`; in-app guests follow the ordinary channel rules of the notifications surface (muted members are never emailed).

## E2E stance
External channels are NOT E2E: a guest on an email bridge could not hold keys, and the server must relay content to email. Creating an external channel states this plainly (the channel is server-readable); internal E2E channels stay untouched. The trust-model doc gains one paragraph at build time.

## Owner decisions (settled by the standing rule; recommended defaults taken)
1. External is a channel kind, irreversible: **yes** - a channel must never silently change its audience class.
2. Guests see exactly one channel, nothing else: **yes** - no thread list, no people, no modules.
3. The email bridge is part of the feature, switchable per organization: **yes** (`email_bridge`), with per-channel token addresses and invited-email sender match.
4. Guest accounts are limited accounts on the existing auth, not a parallel system: **yes** - sign-in, sessions and revocation ride the platform.
5. Invites, accepts, revokes and removals are audit rows: **yes** - external reach is exactly what audit exists for.
6. `max_guests_per_channel` refuses with a clear message: **yes**.

## How it would be built (migration number from master)
- One migration: `channels.is_external`, the guest participant marks, `external_channel_invites` (RLS, KEEP row, dual REVOKEs), the guarded setting + guards, the three doors, the audit kinds; mirror byte-identical.
- API: the invite mail (existing mailer), the accept flow, the inbound-mail endpoint (token address, sender match, plain-text + attachments), the digest worker.
- Web: creation toggle, banner and marks, members/guests tab, the guest channel view; palette labels EN+AR; openapi `0.15.<n>` + `schema.d.ts` regen; Arabic changelog fragment.
- Tests: api door tests (off-refusal, caps, admin rule, archived, token abuse, revoked tokens), bridge tests (sender match, digest frequency), web tests (banner, guest view, RTL), audit-row tests, settings-door test.

## As built
Nothing. Design only; the door is OFF and no table or code exists yet.
