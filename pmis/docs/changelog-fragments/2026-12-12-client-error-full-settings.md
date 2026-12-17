# Client error receiver: full settings

Migration 9372: `observability.client_errors` gains daily quota, per-user/per-address per-minute caps, retention days (null inherits the System Log retention) and admin notification through the central notify pipeline. `GET/PUT /settings/client-errors`, alerts list and acknowledge are exposed to admins, with a Settings > Data > Client errors screen. Defaults preserve current behaviour.
