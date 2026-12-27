# Updater/Support + remote marketplace (packages 34/41, migration 999762)

Activation-only inside carrier #3345: settings `updater.feed`,
`marketplace.remote_catalog` OFF by default; host fixed from Settings, no
config file and zero env in the activation path.

Package 34 (Updater/Support): Test is fingerprint-enforced — testing the
saved config requires its exact fingerprint, testing a draft returns the
fingerprint of that exact draft, and enabling (or applying) with a changed
config is refused until Test runs again; enabling also re-probes in the same
save. The feed accepts feed or signed-manifest field names
(`url`/`package_url`, `sha256`/`package_sha256`, `package_size`) and refuses
conflicting duplicates; check is anti-rollback against
`updater.current_version` in Settings and paginates a feed `releases` list.
Apply requires a signed manifest (Ed25519 over the canonical unsigned
bytes, key in Settings `updater.signing_public_key`, declared
`package_size` mandatory; unsigned feeds are refused and recorded),
actually downloads the package from the pinned host (bounded retry on
transient failure), verifies sha256 and declared size, forces
`updater.require_backup`/`updater.auto_rollback` on, then approves that
exact version through the existing updater door (`updater.feed_url`,
`manual_approve` unless already applying, `updater.approved_version`,
`updater_record` — its Outbox event is the sole event path) so the host
service backs up, applies, health-checks and rolls back; a repeat apply
dedupes, and a failed/refused download is recorded and approves nothing.
The support-centre link must be https without credentials or a private
address; it is probed only when it sits on the pinned host (a foreign host
is opened by the browser, never fetched by the server), rendered on the
screen when usable, exposed at `GET /settings/updater/support-link`, and
synced to the existing `support.portal_url`. Full delete wipes
`updater.feed`, cancels a pending approved version, and clears
`support.portal_url` only when it still holds this feed's link.

The remote catalog (package 41) has exactly one config and door, in
MarketplaceService (`/settings/marketplace/remote/*`): sealed secret sent
only to the catalog origin, sha256 checksum required before install through
the existing package door. The updater door refuses any `remote_catalog`
payload and never reads/writes that key, so saving or wiping the feed
cannot wipe the sealed catalog secret; the screen saves the catalog only
through its own door. The feed is a central-catalogue card
(`switch:updater`, external) and the global external kill switch suspends
test/check/apply/enable. The support link syncs to `support.portal_url`
only while enabled and is cleared there on disable/remove/wipe.
