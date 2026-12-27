# Azure Blob / GCS / WebDAV and FTP/FTPS storage connectors (packages 50/59, migration 12733)

- Azure Blob (SharedKey signing), Google Cloud Storage (service-account JWT
  OAuth) and WebDAV (PROPFIND recursion) join S3/MinIO under the central
  framework: catalogue templates, sealed secrets, provider-native Test
  Connection, smoke fingerprint + freshness, continuation pagination,
  field mapping, conflict policy, inbound mirror, delivery log/dead-letter.
- FTP is FTPS with explicit TLS only (AUTH TLS, PROT P, passive data,
  public addresses only); plain FTP is refused.
- Document storage and data-reset quarantine work through whichever storage
  connection is enabled; no environment variables.
