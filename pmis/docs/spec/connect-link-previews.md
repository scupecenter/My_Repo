# Connect link previews (design; door OFF by default)

Status: **proposed, auto-adopted on landing** (owner standing rule of 2026-12-10). Stacked on the messaging base (0010/0011), the M1/M2 stack (2100/2110; message URLs already live in `message_links`), the FT-10 follower (4256/8056), and the adopted E2E trust model. A pasted link should show what it is: a small card with the page's title, a line of description, and an image, without the reader's browser ever touching the page.

## What this adds
1. **Preview cards**: when a message carries a link, a card renders under it: site name, title, a short description, a thumbnail, and the domain. One card per link, capped per message (setting). The card is cached: one fetch serves every reader.
2. **Server-side fetch, never client-side**: the API fetches the page (metadata only: Open Graph / oEmbed / title), so readers' browsers never contact the site; the fetcher honors robots, refuses private/internal addresses (SSRF guard: no RFC-1918, loopback, link-local, or the organization's own hosts), times out fast, and never executes scripts.
3. **Sender's choice and reader's choice**: the sender removes a preview from their message (per link) before or after sending; the reader hides preview images by default (setting) or dismisses any card for themselves.
4. **Internal links**: links into the PMIS itself (a register row, a dashboard, a thread) render as rich internal cards from the app's own data (title, state, owner), with the recipient's View checked at render time: no View, a generic "no access" card, never a data leak through a preview.

## Settings (everything configurable, OFF by default)
One guarded section `connect.features.link_previews` through the full settings door (edit right, all regions, reason, step-up, If-Match, audit):
- `enabled` (false): the master door. While off, links render as plain links.
- `max_previews_per_message` (3, 1-10): cards per message.
- `fetch_timeout_ms` (3000, 500-10000), `cache_ttl_hours` (24, 1-168): fetcher behavior.
- `allowed_schemes` (`https`): http links never fetch by default.
- `blocked_domains` ([]), `allowed_domains` (empty = all public): the organization's block/allow lists.
- `show_images` (true): organization default for thumbnails; the per-person override lives in `ui_prefs.connect` (and ships ON for the org default; the personal switch is the reader's).
- `previews_in_e2e_threads` (false): whether the server fetches previews for links inside E2E threads at all; automatic-adjacent and privacy-relevant, so it ships OFF (in E2E threads the client may offer a per-link "preview on this device" that fetches locally with the same card).

## Data and doors
- New table `link_previews` (`url_hash` primary key, `url`, `state` (ok/failed/refused), `title`, `description`, `image_url`, `site_name`, `fetched_at`): RLS ENABLE+FORCE, definer-only policy, KEEP row in data-reset.md, `pmis_reset_owner` grant, dual REVOKE lines. One row per URL; `message_links` gains `preview_state` (pending/ready/hidden-by-sender/refused).
- Doors (SECURITY DEFINER, owner `pmis_definer`, EXECUTE to the app roles): `msg_link_preview_hide(p_link_id)` (sender hides a card on their message; any reader dismisses for themselves via `ui_prefs`, no door), and the reads ride the thread payload (preview rows joined by link id, sender-hidden and E2E-gated ones filtered). Fetching is a worker the API triggers after send, never the reader's request path (no reader-triggered network call, no timing oracle). No new permission key.

## UI (web; Arabic RTL + English; every brand and dark mode)
- Card under the message, start-aligned in both directions; image with a show/hide toggle per the reader's setting; hover card for internal links with the row's state; failed fetches fall back to a plain link, never an error card.
- Sender: an × on the card (and on the composer's staged preview) removes it for everyone, with Undo (`lib/optimistic.ts`); reader: dismiss-for-me from the card menu.
- Keyboard and screen-reader paths complete (Arabic-aware names); empty/loading/error states via `States.tsx`; skeleton while the fetch is pending.

## Notifications
None. A preview is part of its message.

## E2E stance
A server-fetched preview means the server sees the URL: in E2E threads that is the owner's call, and the default is NO (`previews_in_e2e_threads` false). The device-side per-link preview keeps the feature available there without weakening the model; the stance doc gains one paragraph at build time.

## Owner decisions (settled by the standing rule; recommended defaults taken)
1. Server-side fetch with an SSRF guard and org block/allow lists: **yes** - reader browsers never fetch; internal ranges refused.
2. Internal PMIS links render from app data with View checked at render: **yes** - previews never bypass permissions.
3. E2E threads default to no server fetch, with a device-side per-link option: **yes** (owner's privacy rule applied to the adopted trust model).
4. Sender removal removes for everyone; reader dismissal is personal: **yes**.
5. Failed fetches render as plain links and are retried once after the TTL, never hammered: **yes**.
6. Audit: fetching and hiding are **not** audit rows; the setting change is audited like every guarded setting.

## How it would be built (migration number from master)
- One migration: `link_previews` (RLS, KEEP row, dual REVOKEs), the `message_links.preview_state` column, the guarded setting + guards, the hide door; mirror byte-identical.
- API: the fetch worker (OG/oEmbed/title parse, robots + SSRF guard, timeout, TTL), the internal-link resolver (register/dashboard/thread cards with View checks).
- Web: cards, staged composer previews, sender removal with Undo, reader dismissal and image setting, skeletons; palette labels EN+AR; openapi `0.15.<n>` + `schema.d.ts` regen; Arabic changelog fragment.
- Tests: api door tests (off-refusal, sender-only hide, block/allow lists, SSRF refusals, E2E gate), fetch worker tests (robots, timeout, TTL, retry-once), web tests (cards RTL, Undo, image setting), internal-link permission tests, settings-door test.

## As built
Nothing. Design only; the door is OFF and no table or code exists yet.
