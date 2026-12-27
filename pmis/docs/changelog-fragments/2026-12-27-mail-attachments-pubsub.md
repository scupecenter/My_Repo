# Mail attachments and Gmail push

IMAP and Gmail attachments are downloaded as real bytes and stored per message; Gmail history sync reads every page without a ceiling, and a verified Pub/Sub push receiver records new history through the outbox.
