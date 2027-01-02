# E-signature pagination, Report Center and mobile surface (packages 24 + 48)

Envelope and delivery lists page with `limit`/`offset` over the whole
table (response carries `total`/`limit`/`offset`), and a bounded sync
run resumes from the stored cursor, so no fixed 100/200-row ceiling
hides older envelopes or agreements. Voiding a sent envelope and a
manual sweep now pass the same fresh-test fingerprint gate as
send/sync. The Report Center gains the `esign_envelopes` ready report
(documents group, Arabic/English) reading only through the audited
`esign_list` door, and Connect Mobile gains a read-only e-signature
surface (envelope list, Adobe signing URLs, delivery state) with no
secret on the device. The connector stays OFF until a System Admin
activates it in Settings -> Integrations & Connectors.
