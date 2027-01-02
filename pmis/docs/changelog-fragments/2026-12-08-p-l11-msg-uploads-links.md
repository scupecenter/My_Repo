## Security: A limit on unsent files and permission checking of record links in messages

- Files uploaded and not yet sent: a maximum of 25 MB and 20 files per user, and unsent uploads older than a day are deleted with their stored files at the next upload.
- Site, register and single-record links in a message are accepted only for what the sender holds view permission for in the target's region.
- Fix: the record lookup in links uses `register_key` and casts `entity_id` to uuid.
