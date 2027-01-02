# Mail attachments and Gmail push

Graph, EWS, IMAP and Gmail attachments are downloaded as real bytes and stored per message, and a missing or oversize attachment fails the sync visibly instead of dropping silently; Gmail history sync reads every page without a ceiling, the Pub/Sub topic and the receiver audience/service account are set from Settings -> Mail, and a verified Pub/Sub push runs the real Gmail history sync at once (events through the outbox).
