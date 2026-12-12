# Notification channels: admin-defined channels in the one store

A new program or provider is added entirely from settings with no coding: `admin_add_custom_channel`
stores its definition in the one channel store (`outbound_channels`), created off by default with the
secret sealed write-only; the admin test-sends and then turns it on like every other channel.
