# OCR/ClamAV + VirusTotal/ICAP (packages 30/58, migration 999761)

Activation-only inside carrier #4510: catalog templates `ocr_clamav`,
`virustotal_icap`; settings `documents.scan_connectors`,
`documents.virustotal_icap` OFF by default; sealed VirusTotal API key,
zero env/daemon in the activation path; Test Connection (clamd PING + OCR
languages) bound to the config fingerprint; full delete wipes config and
secret; unscanned files stay `pending_rescan` in download quarantine and
are never clean until every enabled scanner passes; VirusTotal hash lookup
through pinned-https with daily quota; ICAP REQMOD beside ClamAV; result
recorded on the attachment through the existing storage scan state.

Repair: OCR is bound to `documents.scan_connectors` (enabled + ocr_enabled +
languages ara/eng, fingerprint-gated) in the document-text OCR pass; ICAP
scans the real upload bytes beside ClamAV; the VirusTotal key exists only as
`api_key_envelope` sealed by the framework vault (plaintext stripped and
never read); the daily quota is consumed atomically in the database; Test
Connection records its fingerprint durably and enabling/runtime refuse any
config whose fingerprint differs; failures enter `scan_connector_deliveries`
(dedupe, retry with backoff, dead-letter through `automation_event_outbox`
alone, FORCE RLS doors); field mapping and conflict policy apply provider
verdicts locally; the delivery log is cursor-paginated.
