# Web push: enablement, keys and stale subscriptions

Browser push notifications are off by default. This note covers turning them on, the keys, and what happens to subscriptions over time.

## Enablement

Web push needs three server configuration values: the VAPID subject (a `mailto:` contact for the operator) and a VAPID key pair. Until all three are set, the feature is off: the browser is told `enabled: false` and no public key is served, and a subscribe attempt is refused with 409. The private key never leaves the server; the public key is public by design and is served to browsers only while the feature is on.

## What a push contains

The payload is fully opaque: `{type: "notification", url: "/inbox"}`. No site, task or record content travels through the push service; the signed-in inbox shows the detail with its own filters. Pushes carry a TTL of one hour, so a browser that was offline for longer never shows a stale badge.

## Sending and stale subscriptions

A worker runs every 30 seconds and pushes in batches of 50, one System Log job row (`web_push`) per run with sent/failed counts. When a push service answers 404 or 410, the subscription is expired (browser profile removed, permission revoked) and is marked `gone` automatically; it is never retried. Other failures are recorded and retried on the next pass. A user can also unsubscribe from their own status screen, and administrators see aggregate status at the admin web-push endpoint.

## Key rotation

Rotating the VAPID key pair invalidates every existing subscription, because each browser subscribed against the old public key. After a rotation, browsers subscribe again on their next visit; expect the old subscriptions to drain through the automatic `gone` marking. Rotate only when the private key is suspected to be exposed.

Nothing here changes the off-by-default default or any permission.
