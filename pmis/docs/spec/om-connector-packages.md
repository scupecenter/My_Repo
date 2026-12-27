# OSS/NMS, SNMP/Syslog, Kafka/MQTT (packages 29/44/56, migration 999760)

Activation-only inside carrier #4463: catalog templates `oss_nms`,
`snmp_syslog`, `kafka_mqtt`; settings `om.oss_ingestion`, `om.snmp_syslog`,
`om.kafka_mqtt_bridge` OFF by default. Alarms land only through
`om_oss_alarm_ingest` into `om_noc_events` (`asset_lifecycle` is asset
truth), readings into the one `om_telemetry_readings` door, system events
through `automation_event_outbox` alone; Kafka/MQTT is an optional OFF
external bridge and never parallels the outbox.

## Points 1-8 (file / evidence)

1. Settings screen: `apps/web/src/pages/OmConnectorIngest.tsx` +
   `apps/web/src/api/omConnector.ts` (config, save/enable, test, wipe,
   unmapped, deliveries); settings registry rows in migration 999760.
2. Data/link/key from the screen only, zero env: `saveConfig` in
   `apps/api/src/om/om-connector-ingest.service.ts`; every host/port/topic/
   agent/region/mapping comes from the settings value.
3. Sealed secret, never displayed: `seal`/`unseal` (AES-256-GCM,
   `<field>_enc`, AAD = key+field); plaintext refused at runtime and
   stripped by 999760; config read returns `<field>_configured` only.
4. Test Connection, fingerprint enforced: `probe` (OSS pinned-https,
   SNMP agent GET, MQTT CONNECT, native Kafka Metadata) stores
   `tested_fingerprint`; `gate` recomputes and refuses on mismatch, and
   enabling probes the exact config being saved.
5. Activate/deactivate/delete: `saveConfig` (enable only after a passing
   probe), `enabled:false` save, `wipe` full delete of config + secrets.
6. Actual server linking: worker `reconcile` (jobs process, 30 s) binds
   UDP Syslog + SNMP trap listeners and optional TCP Syslog, polls SNMP
   agents (`snmpGetPacket`/`decodeSnmpMessage`, v1/v2c community, v3 USM
   auth verified + AES-128/DES priv decrypted), consumes native Kafka
   (consumer-group join/sync/fetch/commit, `apps/api/src/om/kafka-native.ts`)
   and MQTT (CONNECT/SUBSCRIBE/PUBACK).
7. Field Mapping + telemetry: `applyFieldMapping` (source paths, severity
   values, `custom_fields` into the row `custom` jsonb, and
   `conflict_policy` source_wins/local_wins/reject enforced in the parser
   and in `om_oss_alarm_ingest`/`om_telemetry_reading_ingest`; an exact
   unique `asset_ref`/`code` resolves to `asset_lifecycle`) in
   `om-connector-ingest.rules.ts`, applied to
   JSON/CSV/consumer rows; `parseTelemetryReadings` catalog-only into
   `om_telemetry_reading_ingest` via `POST /om/operations/connector/telemetry`.
8. Delivery/dead-letter + tests: `om_connector_deliveries` ledger
   (999760) with claim/retry-backoff/dead/requeue doors, publish attempts
   now and from the worker, poison consumer rows dead-letter;
   `apps/api/test/om-connector-ingest.test.ts` covers mapping, telemetry,
   delivery verdict, SNMP polling/community refusal, SNMPv3 authPriv and
   MQTT consumer framing.

## Independent audit repair (points 1-8)

- Alarm conflict: `source_ref` UNIQUE + dedupe partial-unique are updated as
  one locked row (repeat = occurrence, cleared = restored, re-raise reopens);
  an exact unique `site_code` resolves to `public.sites` (FK RESTRICT),
  ambiguous/unknown stays unmapped. Any of the three OFF-by-default packages
  may feed `om_oss_alarm_ingest`; telemetry accepts `om.oss_ingestion` too.
- Delivery ledger: attempts count at finish (immediate + poison dead-letter),
  claim is publish-only lease; doors are permission-guarded in SQL and the
  settings screen requires `admin.settings` view/edit. Registry rows are
  `sensitive` so sealed values are masked in catalogue/audit.
- Wipe is the one delete door (registry OFF default remains); the fingerprint
  binds the sealed ciphertext hash, and `*_enc` cannot be injected by save.
- MQTT CONNACK refusal is honoured, packets are capped at 1 MiB, QoS1 is
  acked only after handling; SNMPv3 auth/priv are required when configured
  (SHA-256 USM key length fixed); v3 polling is refused at Test (traps only),
  healthy polls raise no alarm, failure raises and recovery clears.
- Listeners are fail-closed: `allowed_sources` (exact IPs / IPv4 CIDRs) is
  required at Test/enable and an empty list admits nobody (Syslog has no
  other authentication); TCP Syslog is buffer/time capped.
- MQTT: `mqtt_tls` (verified TLS, optional screen `mqtt_ca_pem`, default
  port 8883) is required whenever a password is sealed — a password never
  travels plain TCP; publish, consumer and Test share the one socket door.
- OSS native polling: `poll_enabled` + `base_url` polls the alarms endpoint
  pinned-https with offset/limit pages (1000 per page, no page cap), optional sealed
  `api_key`, field-mapped into `om_noc_events`. Wipe closes listeners and
  the MQTT/Kafka consumer immediately, not only at the next reconcile. Pagination is unlimited: inbound JSON/CSV/telemetry batches and the
  unmapped/delivery lists process every row, never silently truncated. Unmapped resolve is on screen.

## FINAL-AUDIT-60 repair (29/44/56)

- Kafka is native wire protocol only (`kafka-native.ts`): Metadata,
  Produce record-batch v2 (CRC32C, murmur2 partitioner, acks 1/-1),
  consumer-group Join/Sync/Fetch/OffsetCommit/Leave, ListOffsets for
  `auto_offset_reset`, SASL PLAIN/SCRAM-SHA-256 with the sealed
  `kafka_password`, TLS required whenever a password is sealed. The REST
  proxy (`bridge_url`) is removed from code, defaults and catalog.
- OSS alarms/telemetry carry `asset_id`/`asset_ref`/`site_id`, `custom`
  fields and `conflict_policy` end to end (parser -> SQL doors); alarms
  still land only in `om_noc_events`, events only through
  `automation_event_outbox` (the delivery ledger is bridge state, and its
  dead-letter emits through the outbox).
- Surfaces: catalog templates `oss_nms`/`snmp_syslog`/`kafka_mqtt`, web
  Settings screen, Connect Mobile `om-connector.ts` cards, Report Center
  `om_noc_alarms`, OpenAPI connector doors, relations-map.
