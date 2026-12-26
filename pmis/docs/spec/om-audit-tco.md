# O&M audit pack and energy/TCO (999753)

Audit packs are evidence over projects/external_parties: audience
internal/customer/regulator, redaction re-checked in the database,
manifest hashes recomputed in the database, download logged, expiry and
revocation enforced by the door. Signing is optional through the KMS/HSM
door; unsigned is stated, never faked. Energy/TCO reads the one telemetry
table and lease obligations when present and names absent sources instead
of inventing figures. Settings OFF by default; FORCE RLS; can_execute=false.
