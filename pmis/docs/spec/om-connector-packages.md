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
   SNMP agent GET, MQTT CONNECT, Kafka bridge GET) stores
   `tested_fingerprint`; `gate` recomputes and refuses on mismatch, and
   enabling probes the exact config being saved.
5. Activate/deactivate/delete: `saveConfig` (enable only after a passing
   probe), `enabled:false` save, `wipe` full delete of config + secrets.
6. Actual server linking: worker `reconcile` (jobs process, 30 s) binds
   UDP Syslog + SNMP trap listeners and optional TCP Syslog, polls SNMP
   agents (`snmpGetPacket`/`decodeSnmpMessage`, v1/v2c community, v3 USM
   auth verified + AES-128/DES priv decrypted), consumes Kafka REST
   (create/subscribe/poll) and MQTT (CONNECT/SUBSCRIBE/PUBACK).
7. Field Mapping + telemetry: `applyFieldMapping` (source paths +
   severity values) in `om-connector-ingest.rules.ts`, applied to
   JSON/CSV/consumer rows; `parseTelemetryReadings` catalog-only into
   `om_telemetry_reading_ingest` via `POST /om/operations/connector/telemetry`.
8. Delivery/dead-letter + tests: `om_connector_deliveries` ledger
   (999760) with claim/retry-backoff/dead/requeue doors, publish attempts
   now and from the worker, poison consumer rows dead-letter;
   `apps/api/test/om-connector-ingest.test.ts` covers mapping, telemetry,
   delivery verdict, SNMP polling/community refusal, SNMPv3 authPriv and
   MQTT consumer framing.
