# E-sign envelope lifecycle (migration 12314, items 8/10/5)

Complete envelope above `engines/document-esign.ts` and the FT-39/12314 provider auth in
#3901. Full automation: settings and triggers drive every step; a person decides only at
decision points (sign, decline, void, policy/settings). No manual middle step.

## Approval-level journey (PRINCE2/PMBOK, continuous levels)
Raise (create; policy `auto_send` sends at once) -> appears to the active signer level
(sequential: next signer only; parallel: all) -> action (sign/decline through the provider)
-> return (decline/void/expiry/supersede returns the envelope to the raising level with
`returned_at`/`return_reason`) -> the lower level reads state and the approving entity
(`GET .../verify` -> `approval`: level, provider, signed signers, quorum, effect, link) ->
automatic effect (signed copy lands once as a new slot file version, slot moves to
`uploaded` for the approval engine; record/legacy refs record certificate + signed ref) ->
central notification with a link at every transition (creator + known signer users).

## Settings (flexible, per scope party > project > document_type > role > global)
`esign_policy_rules`: enabled, requirement mandatory/optional/conditional, assurance 0-3
(0 attestation, 1 internal seal + re-authentication, 2 provider esign, 3 PAdES + timestamp),
routing sequential/parallel, quorum, expiry days, reminder interval/cap, second approver
for void, approval level, `auto_send`, `escalate_after_reminders`,
`auto_supersede_on_expiry` + `auto_resend_max`. Defaults fail closed: mandatory,
assurance 2, parallel, quorum = signer count, 14 days, reminder 72h x3. An envelope may
raise assurance or tighten terms, never lower a mandatory requirement or the assurance
floor. The resolved policy is frozen in `policy_snapshot` at creation.

`esign_provider_adapters`: provider + config + encrypted secret per scope, resolved with
the same precedence. Disabling an adapter (or the global setting) blocks new envelopes and
sends only; existing envelopes stay readable, verifiable and completable by a signed
callback, so switching a provider off never invalidates old evidence.

## Webhook
HMAC-SHA256 `X-Signature` over `<timestamp>.<raw body>` when `X-Timestamp` is sent
(tolerance `esign_webhook_tolerance_seconds`, default 300), else over the raw body; secret
is the dedicated `webhook_secret` in the secret envelope when configured, else the provider
secret. Forged/stale: 401, never reaches the database. Idempotency: `X-Idempotency-Key`
(or delivery id, else hash of the signed bytes) + payload hash in `esign_webhook_events`;
duplicate returns the envelope unchanged (`duplicate: true`), same key with different bytes
is refused, late (past deadline or after void/supersede/decline/expiry) and out-of-order
sequential signers are rejected and recorded. Provider completion below quorum is refused.
On completion with landing pending, the API downloads the signed copy through the adapter
(`esign_download_path` template), stores it through protected storage (scan + encryption)
and lands it exactly once (`esign_land`, row-locked, `landed_file_id` unique).

## Automation triggers
Hourly `esign_sweep` job (job_registry switch, JobsService policy tick, signed job context):
expires overdue rounds, fires due reminders (provider `esign_reminder_path` + central
notification), escalates once when reminders are exhausted or landing failed, retries
pending landings, and auto-supersedes an expired envelope within `auto_resend_max`, sending
the replacement at once. `POST /integrations/esign/sweep` is the same pass on demand.
Void also calls the provider (`esign_void_path`) when configured; the local void stands
regardless and the provider result is reported.

## Acceptance
`apps/api/test/esign-envelope-lifecycle.test.ts`: sequential journey (forged/stale/
out-of-order rejected, duplicate returned, quorum completes, verify shows approval level +
approving entity, void needs second approver, late rejected) and parallel quorum with
per-party adapter/policy (disable blocks new, old stays valid), supersede, reminder sweep,
expiry sweep with return marker. Slot landing once is covered at the database door.

## Steering-committee binding (#4050 consumer)
An envelope may bind one frozen steering decision version: `steering_decision_id`,
`steering_submission_id`, `steering_decision_sha256`, `steering_evidence_pack_sha256`,
with `document_sha256` equal to the decision fingerprint and a `slot:<uuid>` or
`record:steering_decisions:<decision_id>` reference (all-or-none, database-enforced).
One live envelope per decision: a repeat create for the same fingerprint returns it; the
same decision under a different fingerprint is refused (supersede for a new version). A
callback echoing a different `document_sha256` is rejected and recorded. Completion writes
`trust_event` (`steering.decision.esign_completed`, decision/submission, both fingerprints,
assurance, signed/quorum, landing, certificate) for the steering register to consume;
approval itself stays with that register (`approval.owner=steering_committee_register`,
`approval.effect=none_envelope_only`) — the envelope never approves. `digitally_signed`
is true only on a valid verification over the same fingerprint: completed + quorum +
landed/`not_applicable` + assurance >= 2; assurance 3 additionally requires cryptographic
PAdES verification of the downloaded PDF (`verifyPadesSignature`: ByteRange digest equals
CMS messageDigest, signer signature verifies against the embedded certificate, timestamp
token present; chain trust follows provider/TSA policy) frozen as `pdf_crypto_verified`.
Provider sends carry `Idempotency-Key` plus `envelope_id`/`idempotency_key` in the body,
an already-sent envelope is never re-sent, and the landed copy uses a deterministic
storage key so a retried landing cannot orphan a second object.

## Trust assurance bridge (12312/1453)
Envelope creation resolves the central trust policy (`trust_resolve_policy`)
for the same party/project/document-type/role scope and freezes it into
`policy_snapshot.trust_policy`. A mandatory/conditional trust policy floors
the envelope assurance and requirement; while trust is not activated in
Settings, creation under such a policy fails closed. A landed completion
writes a `signed` row into the unified `trust_evidence_log` at the envelope
assurance (2/3) bound to the landed file hash — that row is what
`trust_gate` reads for the landed document. Void/supersede of a completed
envelope writes the terminal `voided`/`superseded` evidence row that closes
the gate again. Steering-bound envelopes carry the decision as the evidence
subject. Evidence is written only by definer doors; the app role has no
write grant on the log.
