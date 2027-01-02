# S3 / MinIO storage connector (package 27, migration 12732)

- S3/MinIO is now a connector under the central framework: template in the
  unified catalogue, Settings screen fields (endpoint, bucket, region,
  variant, prefix, conflict policy), sealed vault secret, signed HeadBucket
  Test Connection, smoke gate with configuration fingerprint and freshness
  enforced at save/enable/use.
- Native signed client over pinned https: list with continuation pagination,
  put/get/head/delete/copy, retry with backoff, checksum idempotency,
  delivery log + dead-letter through intfw_events/automation_event_outbox.
- Document storage resolves the enabled storage connection per operation
  (no restart, no environment variables); local disk stays the fallback.
- Data reset quarantines files inside the bucket through the storage client.
- Inbound sync mirrors bucket objects locally with field mapping (custom
  metadata included) and a manual/external_wins/local_wins conflict policy.
