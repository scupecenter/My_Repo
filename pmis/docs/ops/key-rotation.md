# Key rotation

The installer generates four keys into `/etc/gsdn-pmis/pmis.env`. This page says when and how to replace each one.
Never print a key, paste it into a ticket or put it in a log: every command below reads it from a variable. After
any rotation, run `sudo bash tools/install/check-secrets.sh` to confirm the file permissions still hold.

| Key | Used for | Rotation documented in |
|---|---|---|
| `PMIS_CONTEXT_KEY` | signs the context of every database transaction | [RUNBOOK section 9](../../infra/RUNBOOK.md) (zero-downtime, the database verifies old keys until they expire) |
| `FILE_ENC_KEY` | encrypts the uploaded documents | [RUNBOOK](../../infra/RUNBOOK.md): `FILE_ENC_KEY_ID` and `FILE_ENC_OLD_KEYS` keep old files readable |
| `LOG_HMAC_KEY` | masks identifiers in the security log | below |
| `TOTP_ENC_KEY` | encrypts the two-factor secrets | not rotatable: a new key cannot read the old ciphertexts, so every enrolled user would have to enrol again |

## LOG_HMAC_KEY

The API hashes the identifier typed in the sign-in box with this key before writing it to the security log, so the
log groups repeated attempts without keeping the typed text. Rotating the key changes the masked values: attempts
logged before the rotation no longer group with attempts logged after it. Nothing breaks, and no data is lost.

Rotate it when somebody who could read `pmis.env` leaves, or at once if the file may have leaked.

1. Put the new key in `pmis.env` (the sed replaces the line without showing it):

       NEW=$(openssl rand -hex 32)
       sudo sed -i "s/^LOG_HMAC_KEY=.*/LOG_HMAC_KEY=$NEW/" /etc/gsdn-pmis/pmis.env
       unset NEW

2. Restart the API: `sudo systemctl restart gsdn-pmis-api`.
3. Check: sign in with a wrong password once, then open Logs. The new entry shows a masked identifier; entries from
   before the rotation keep their old masked values.
