# ARCH46-27 webhook replay expiry (99997)

Inbound webhooks keep the one existing door: HMAC over
timestamp.nonce.body, timestamp freshness inside the per-source replay
window from Settings, and nonce dedup by unique index (409 replay).
Nonces now expire after the maximum window plus grace
(inbound_replay_expire, called throttled by the receiver), so a sender
may reuse a nonce with a fresh timestamp and signature while a captured
request still fails freshness. Outbound signing is unchanged.
