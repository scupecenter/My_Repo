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
