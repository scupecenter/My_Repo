## 2026-12-08: Messaging switch readers need a signed-in user
**Security**
- `messaging_features()` and `messaging_open()` (migration 8056) now refuse a call with no actor. Every caller (the messages screen and the send, reply and read doors) already runs inside a user session, so nothing changes in use.
- Same names, owner and grants; no new table or key.
