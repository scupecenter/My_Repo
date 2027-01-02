# OCR/ClamAV + VirusTotal/ICAP (packages 30/58, migration 999761)

Activation-only inside carrier #4510: central catalog templates
`ocr_clamav`/`virustotal_icap` in both connector catalogues; settings
`documents.scan_connectors`, `documents.virustotal_icap` OFF by default;
the Settings screen (Arabic/English) carries every field, Test Connection,
enable and full delete; zero env/daemon in the activation path (the legacy
`MALWARE_SCAN`/`CLAMD_*` environment and the legacy OCR switch activate
nothing, bypass nothing and block nothing: enabling OCR in Settings is
the complete activation, and the legacy switch is kept a truthful
reflection of the connector). The sealed-key expiry date is a Settings
field, validated on save and enforced at every runtime gate.

The VirusTotal API key is sealed in the framework vault; the envelope
lives in the settings row (`api_key_envelope`, stripped from every
response, only `secret_set` + `secret_version` shown) and plaintext is
never stored, returned or logged. No parallel secret/verdict/queue
table exists. A settings guard trigger strips plaintext secret-shaped
keys on every door, derives secret_set/secret_version from the
envelope, re-arms the Test gate and disables the connector on any
configuration change (secret rotation included), and lets test/quota
fields move only through their own doors. Test Connection probes every configured component (clamd
PING, OCR worker load with the packaged ara/eng data, VirusTotal key probe
counted against quota, ICAP OPTIONS on a pinned address) and records the
config fingerprint durably; enabling and every runtime gate (upload,
rescan, OCR pass, Excel gate, support attachments, manual lookup/ICAP,
delivery retry) refuse a config whose fingerprint differs.

Unscanned files stay `pending_rescan` and are never clean until every
enabled scanner passes; download quarantine applies while a scanner is
enabled with a passed Test fingerprint, and with every connector OFF
(the default) downloads behave exactly as before activation. ClamAV scans the real bytes by
INSTREAM from the Settings endpoint; OCR reads clean files with the
Settings languages; VirusTotal is a pinned-https hash lookup to
VirusTotal itself only, with real-byte upload for analysis only when the
admin enabled `vt_upload_enabled`; ICAP REQMOD sends the real bytes to a
validated, DNS-pinned endpoint (metadata/link-local refused). Custom
field mapping (VirusTotal stats, ICAP virus header) and conflict policy
apply provider verdicts locally on the attachment; the daily quota is
consumed atomically in the database on every VirusTotal call; verdicts
live on the attachment scan state (no verdict cache table).

Failures enter `automation_event_outbox` alone (source
`scan_connector`: dedupe, claim with lease, retry with backoff,
dead-letter, requeue from Settings); the delivery log is
cursor-paginated in the database over those rows. Full delete wipes
config, sealed secret and outbox delivery rows, turns the legacy OCR switch
off, removes any generic framework connection for the provider, and
returns the connector to OFF.

Surfaces (point 9): OpenAPI carries the nine scan-connector doors and the
generated web client matches the contract (schema parity gate); the Web
Settings tab is the only configuration surface (admin-only, Arabic/English).
Mobile has no scan configuration surface: mobile uploads pass through the
same storage door, so the Settings gate, quarantine and verdicts apply
unchanged. Report Center carries no scan report: the operational reading is
the cursor-paginated delivery/quota log in Settings, and verdicts live on
the attachment scan state every register already reads.

## FINAL-AUDIT-60 repair (30/58)

- Pagination has no 100 cap anywhere: the deliveries door limit,
  `page_size` validation (1..100000) and the SQL
  `scan_connector_delivery_page`/`_claim` limits honour the admin
  page size as given; the cursor walks every row.
- Support-centre webhook delivery in this carrier goes through
  pinned-https (`resolveWebhookUrl` + `requestPinnedHttpsBody`); no bare
  `fetch` remains in `support-centre.service.ts`.
- Surfaces: catalog templates `ocr_clamav`/`virustotal_icap`, web Settings
  screen, Report Center `document_scan_verdicts` (documents register),
  OpenAPI doors, relations-map. Mobile has no scan surface. Zero
  parallel table/queue: retry/DLQ is `automation_event_outbox` alone,
  the sealed envelope is in the settings row, verdicts on the
  attachment scan state.
