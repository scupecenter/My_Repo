# Key rotation and secret sealing

Every secret the admin enters in Settings — storage S3 keys, the backup destination key,
integration credentials, the meeting-voice key, TOTP seeds — is **sealed**: AES-256-GCM with a
fresh random nonce per secret and an additional-authenticated-data (AAD) string naming its
setting (for example `voice.meeting`, `backup:s3`). Activation secrets (the vendor public key
and the meeting-voice key) seal with the integration secret key, never the TOTP key itself;
values sealed before that change still open through the legacy key in the same ring. The sealed text is all that is stored in
the database; the API never returns a secret, only whether one is stored (`has_secret`).
Wiping a secret in Settings deletes the sealed text. A sealed value copied into another setting does not open,
because the AAD differs.

## The master keys (server environment, never in the database)

The installer writes the system environment file (`SYSTEM_ENV_FILE` from the identifier registry, mode 0600, owned by the service user):

| Key | Seals / signs | Loss consequence |
|---|---|---|
| `FILE_ENC_KEY` (+ `FILE_ENC_KEY_ID`) | Uploaded files at rest and settings secrets sealed with it | **Permanent**: every file and sealed secret encrypted with it is unreadable forever. There is no recovery path and no back door. Restore only works with the same key. |
| `TOTP_ENC_KEY` | Two-factor seeds; legacy sealed activation values still open through it | **Permanent for those secrets**: users re-enrol 2FA, and any legacy sealed value not yet re-saved must be re-entered in Settings. The data itself is intact. |
| `INTEGRATION_ENC_KEY` | Integration and activation secrets (vendor key, meeting voice) | Sealed integration/activation secrets must be re-entered in Settings; while unset, a domain-separated key is derived from `TOTP_ENC_KEY` instead. |
| `PMIS_CONTEXT_KEY` | Database session/context signing | Sessions and signed contexts stop verifying; users sign in again. Keep the old key listed until its contexts expire. |
| `LOG_HMAC_KEY` | Pseudonymising identifiers in logs | Historical log pseudonyms can no longer be correlated. No data loss. |

**Keep a copy of the system environment file outside the server** — in the customer's password manager
or sealed envelope, never in the same backup as the database. A database backup without the
keys restores a system whose files and sealed secrets cannot be opened. A key without a backup
opens nothing. Both halves are needed, stored apart.

## Rotating

- `FILE_ENC_KEY`: add the new key as `FILE_ENC_KEY` with a new `FILE_ENC_KEY_ID`, and list the
  old key in `FILE_ENC_OLD_KEYS` (`id:base64key`, comma-separated). New writes use the new key;
  old files keep opening. Remove an old key only after every file written under it has been
  re-encrypted or has aged out — removing it early makes those files unreadable.
- `TOTP_ENC_KEY`: not rotatable in place. Plan a window: set the new key, restart, every user
  re-enrols 2FA, and every sealed settings secret still under it (storage, backup destination,
  legacy activation values) is re-entered and re-tested in Settings. Until re-entered, those
  features fail their connection test and stay off — they never fall back to plaintext.
- `PMIS_CONTEXT_KEY`: set the new key, keep the old one accepted until outstanding contexts
  expire, then remove it. Users may need to sign in again.
- `LOG_HMAC_KEY`: replace and restart. New pseudonyms differ from old ones by design.

## Rotating or revoking a Settings secret from the screen

A Settings secret rotates by entering the new value on its screen, passing the real
connection test with the exact values, and saving; the old sealed text is discarded on
save. Wiping deletes the sealed text and turns the feature off until a new secret is
entered and tested. Neither action ever returns a secret. Rotating the master sealing
keys themselves is the separate server procedure above.

## License and backup keys are different

- The **signed-license vendor public key** is entered in Settings → Data → Activation — paste
  the PEM or upload the `.pem` file, test it, compare its fingerprint with the vendor's, then
  save and enable it (step-up, reason, audited). The Settings key is the only key
  signed-license verification uses: no server environment or server file supplies it, the
  release placeholder is refused, and disabling or wiping it in Settings stops verification
  (fail closed; existing use keeps working). It is public: losing it
  loses nothing, re-paste it. The vendor **private** key never enters this system; its loss is
  the vendor's problem, and a new key pair means customers paste the new public key. Replacing,
  disabling or wiping the key under an existing signed license needs an explicit confirm in
  the same screen, so a license is never orphaned silently.
- The **signed-update and code-integrity vendor public key** is embedded at
  packaging beside the install tools (`trusted-update-key.pub` with its
  fingerprint). While it is absent or still the release placeholder, signed
  updates are refused (fail-closed); there is no provisioning script and no
  server-file copy of any vendor key. Rotation is a new package embedding the
  new key and fingerprint (the old key stops verifying at once). The
  Settings-entered key above stays sealed in the database and governs
  in-application verification only.
- **First activation is data entry only** (no environment edit, no code): install the vendor
  public key as above, then in Settings → Data → Sales readiness use **Verify** on the signed
  license document, import it, and switch the license-expiry notices on in the license section.
  The setup wizard's license step does the same in one form. A text `WORKSPACE-…` key alone does
  not activate while a signed license is required (the default); turning that requirement off
  in the protection settings is the audited admin decision that re-allows the text key.
- **Backup encryption keys** (age/recipient keys on the backup page) decrypt backups. Losing
  the private half makes every backup encrypted to it unrestorable, even though the backup
  files are intact. Store it with the master keys, apart from the backups themselves.

## Checklist after any rotation

1. Restart the API and confirm health.
2. Open Settings → Data → Backup and run the connection test for storage and the backup
   destination; run a backup now and a restore drill from the newest file.
3. Test meeting voice and one integration connection.
4. Confirm a user can sign in with 2FA (or has re-enrolled).
5. Update the off-server copy of `sham.env`; destroy the old copy.
