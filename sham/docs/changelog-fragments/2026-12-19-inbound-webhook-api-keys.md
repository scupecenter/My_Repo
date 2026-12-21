# Inbound webhooks & API keys (9996, #4054)

Inbound sources can be linked to a webhook/api_key framework connection from Settings, with allowed events, a body-size cap and a replay window; API keys carry explicit scopes (inbound:push/files/test), a signed test send runs through the receiver itself, and revoked/expired keys can be deleted. Secrets stay sealed and are never returned.
