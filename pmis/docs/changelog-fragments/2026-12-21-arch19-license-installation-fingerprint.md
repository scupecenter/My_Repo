# Architecture item 19: license bound to installation fingerprint

- The installation gains a fingerprint generated once (migration 99810 section 4, inside the
  still-unmerged license-completion migration on #4067 because 9981 sorts after 9968 in
  lexicographic order); the protection screen and `installer_status` show it.
- A vendor-signed license payload may carry `installation_fingerprint`; the signed guard
  requires the stored value to equal the payload, and `license_gate_check` refuses NEW use
  only (new seats, new module writes) with `installation_fingerprint_mismatch` on a different
  installation. Reads, existing users/data, Settings and the import door keep working — no
  kill-key. Unbound legacy licenses (null) are unchanged.
