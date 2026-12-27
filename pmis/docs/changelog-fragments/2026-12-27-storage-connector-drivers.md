# Storage connector drivers: Azure Blob, Google Cloud Storage, WebDAV, FTP, SFTP (packages 50 + 59, migration 12733)

- Five more storage drivers join S3/MinIO under the central framework, one
  template each in the unified catalogue, OFF by default: Settings screen
  fields per driver (Arabic/English), sealed vault secret (never displayed),
  zero environment variables, driver-native Test Connection, and the smoke
  gate with configuration fingerprint and freshness enforced at save (a
  secret edit re-arms it), enable and every use. Deleting a connection
  removes its config, secret and inbound mirror rows in one audited write.
- Native clients, no provider SDK: Azure Blob REST (SharedKey/SAS) and
  Google Cloud Storage JSON API (service-account JWT) and WebDAV
  (PROPFIND/PUT/COPY) over pinned https with SSRF/DNS-rebinding defence;
  FTP/FTPS over net/tls with passive-address validation; SFTP with an
  in-tree SSH transport (curve25519/ECDH, pinned host-key fingerprint,
  aes-ctr + hmac-sha2, password or private-key auth) because the repository
  carries no SSH dependency. List pagination follows each provider
  (marker/pageToken/continuation, recursive traversal for WebDAV/FTP/SFTP);
  retry with backoff, dedupe, delivery log and dead-letter ride
  intfw_events + automation_event_outbox only.
- Document storage and data-reset quarantine work through whichever storage
  connection is enabled; the stored-object driver vocabulary widens from
  local|s3 to local|s3|azure|gcs|webdav|ftp|sftp (migration 12733). Web,
  Mobile, Report Center, OpenAPI and the relations map stay in sync; the
  inbound mirror keeps its FK, guard trigger, closed grants and FORCE RLS.
