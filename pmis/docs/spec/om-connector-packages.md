# OSS/NMS, SNMP/Syslog, Kafka/MQTT (packages 29/44/56, migration 999760)

Activation-only inside carrier #4463: catalog templates `oss_nms`,
`snmp_syslog`, `kafka_mqtt`; settings `om.oss_ingestion`, `om.snmp_syslog`,
`om.kafka_mqtt_bridge` OFF by default; sealed machine/community/auth/priv
secrets, zero env; Test Connection bound to the config fingerprint;
TMF642 + JSON/CSV parsers, machine HMAC, storm-window dedupe, rate limit,
clear-on-restore, auto-ticket severity proposal, unmapped queue with human
resolution, metrics catalog; SNMP v2c/v3 traps/polling and Syslog into
`om_noc_events` only (`asset_lifecycle` is asset truth); Kafka/MQTT is an
optional OFF external bridge and never parallels `automation_event_outbox`.
