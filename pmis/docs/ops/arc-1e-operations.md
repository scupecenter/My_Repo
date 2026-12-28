# ARC 1E operations (migrations 999642-999648)

- **Worker (ARC-10).** The installer renders two units: the API
  (`PROCESS_ROLE=api`) and the worker (`PROCESS_ROLE=worker`, no HTTP
  port, own `MemoryMax`). Compose has a matching `worker` service.
  `worker_instances` heartbeats every 30 s; Settings > System health >
  Processes (`GET /settings/system-health/processes`) shows both roles
  and flags a worker stale after 90 s. Background loops already refuse
  to run in the api role (`jobsEnabled` is false there), and every gated
  pass holds a per-code advisory lock, so two workers never run one code
  twice. If no worker heartbeat exists, the all-in-one role still runs
  the loops, so a small install never stops.
- **Queues (ARC-13).** `queue_census_json()` counts every known queue
  table that exists as a plain or partitioned table (relkind `r`/`p`;
  views are never counted). `plc_governance_dispatch()` is the consumer
  the governance outbox lacked: pending rows younger than 7 days route
  to the one automation outbox door when present and are marked sent;
  older rows are marked dead, never silently dropped. The worker drains
  it every minute.
- **Standby (ARC-11).** `tools/install/install-standby.sh <primary>
  <join-token>` builds a streaming replica with a slot; set
  `max_slot_wal_keep_size` on the primary so a dead standby cannot fill
  its disk. `promote-standby.sh` refuses while the primary answers or
  lag exceeds the threshold, then promotes and starts worker then API.
  `GET /settings/system-health/replication` reads
  `replication_status_json()` (lag, slots, `pg_is_in_recovery`).
  Thresholds: `standby.enabled`, `standby.max_lag_seconds` (off/60).
  A live two-host promotion test is a host acceptance step, not code.
- **Retention and partitioning (ARC-14).** `partition_maintain(3)`
  creates three months of partitions ahead on parents that are already
  partitioned and reports the rest with their relkind; converting a
  populated plain table is a maintenance-window host operation.
  `retention_runs` records archive path, SHA-256, moved/held rows and a
  30-day grace window for undo.
- **SIEM (ARC-15).** Settings > Security > SIEM export
  (`GET/PUT /settings/siem-export`, `POST .../test`): transport
  HTTPS-JSON (pinned client) or syslog-TLS (RFC 5424), format ECS or
  CEF, streams audit/security/sign-in/admin. `siem_cursor` advances
  only after the receiver accepts a batch, so a stopped receiver loses
  no row. Off by default.
- **Privacy (ARC-16).** `personal_data_map` seeds the mapped columns
  with their erase action; `data_subject_requests` carries
  access/erase/correct/restrict with a deadline from
  `privacy.dsar_deadline_days`. Erase anonymises with a stable
  pseudonym and never touches the audit chain. Off by default
  (`privacy.dsar_enabled`).
- **Step-up (ARC-17).** Migration 999647 declares `step_up=true` for
  every `security.*`, `data_reset.*`, `integrations.*`, retention,
  backup and `ai.actions.*` registry row and backfills registry rows
  for settings keys that had none. The imports excel-security write
  now demands a fresh step-up in code.
- **Release (ARC-21, Master decisions 804/806/808).** REPLACE is a
  temporary unsigned draft until the first production release,
  conditional on complete signing, secure offline-vault custody and
  tests passing — not a custody block and never a production state.
  Production boot and signed mode fail closed while REPLACE/empty. Settings > Security >
  Release signing (`GET/PUT /settings/release-signing`, key
  `security.release_signing`, step-up + reason) records only mode
  (`unsigned_draft`/`signed`), `key_custody=offline_vault`,
  `rotation_days` (default 365), the public-key SHA-256 fingerprint and
  whether the public key is embedded; private key material is refused
  and never stored. Signed mode is refused while the embedded key is
  REPLACE or no fingerprint is recorded.
  `tools/vendor/release-key.sh generate|rotate|fingerprint <vault-dir>`
  runs only on the vendor machine: it refuses a vault inside a git tree,
  writes the Ed25519 private key 0600 in a 0700 vault, never overwrites
  (rotation archives the old key 0600 and writes a rotation record with
  old/new fingerprints and the trust-overlap rule), and prints only the
  public key path and fingerprint. No vendor key is fabricated by the
  system, CI or this tooling. `.github/workflows/release.yml` on a tag
  builds API/web, an SPDX SBOM, `manifest.json` and checksums, and stops
  at an unsigned draft; `tools/vendor/sign-release.sh` signs offline and
  refuses while the embedded public key is REPLACE or mismatched.
  Decision 806 trust bundle: `tools/install/trust-bundle.json` is the
  public registry shipped to customers (`bundle_version` anti-rollback;
  keys with `key_id`, Ed25519 `public_key_pem`, `status`
  active|retired|revoked, `not_before`, `expires_at`). The private key
  exists only in the vendor offline vault — never CI, customer host or
  database. `release-key.sh generate|rotate` writes/updates the bundle
  (rotation retires the old entry and bumps `bundle_version`; revoke by
  setting `status: revoked` and bumping). Verification
  (`tools/install/verify-update-package.sh` and
  `apps/api/src/common/release-trust.ts`) is fully offline and
  fail-closed: empty/REPLACE bundle, unsigned package, forged signature,
  revoked/retired/expired/not-yet-valid key and package/bundle rollback
  are refused; production boot refuses an empty/REPLACE bundle
  (`TRUST_BUNDLE_PATH`), and REPLACE bypass exists only in
  development/test with the explicit `ALLOW_REPLACE_TRUST_DEV=true` flag.
  `sign-release.sh` signs `manifest.json` and `sbom.spdx.json`, emitting
  raw `.sig`, Cosign-compatible `.cosign.sig` (base64 for
  `cosign verify-blob --key`) and Minisign `.minisig` per file, and
  copies the public bundle into the release. Settings record
  `trust_bundle_version` and `active_key_id` alongside the fingerprint.
- **Cache (ARC-22).** Statement triggers on `settings`,
  `user_role_assignments` and `users` NOTIFY `cache_invalidate` with
  the group name; a 30 s poll fallback clears the dashboard cache when
  another process moved settings, bounding staleness without a
  dedicated LISTEN connection.
- **Performance (ARC-23).** `perf_trigger_census_json()` counts user
  triggers per table (relkind `r`/`p`); `perf_budget_runs` records each
  budget evaluation. Enforcement binds only in `enforce` mode with an
  established baseline from 10 main runs; until those runs are recorded
  the gate warns. Splitting the entry chunk and merging the register
  triggers need live volume measurements first.

- **KEK recovery link (ARC-12, Master decision 806).** The same offline
  custody model covers the sealed-secret KEK: `tools/backup/kek-recovery.mjs`
  (carrier #4549) exports three passphrase-encrypted Shamir 2-of-3 shares,
  and `tools/install/restore-drill.sh` reconstructs from any two, verifies
  the SHA-256 fingerprint and proves the restored envelope. Custodians hold
  shares/passphrases separately; the KEK itself is never in CI, the database
  or this settings surface. Release signing (ARC-21) and KEK recovery
  (ARC-12) are the two offline-vault key architectures; both fail closed.
