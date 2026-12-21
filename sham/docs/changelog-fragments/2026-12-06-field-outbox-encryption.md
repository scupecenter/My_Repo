## 2026-12-06 (Improved): Encrypting the Field mode queue on the device
**Improved**
- The Field mode queue and the lists saved on the device (photos, positions, signatures and form answers) are now encrypted at rest with a per-user key that cannot be extracted and never leaves the device, instead of being saved as plaintext in the device database.
- What was saved unencrypted by older versions is read once and re-saved encrypted automatically, and signing out deletes the queue, the lists and the key together. The send order and the settings limits stay as they are.
- Who sees it: Field mode users. Nothing is public and nothing is deleted.
