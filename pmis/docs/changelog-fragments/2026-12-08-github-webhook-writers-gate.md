## GitHub: the four webhook writers verify the caller

### Security
- The functions github_event_seen, github_event_mark, github_link_upsert and github_link_ci (SECURITY DEFINER) now refuse any call not carrying the signed job context github_webhook (migration 9398). The service opens this context only after verifying the delivery HMAC signature, and the application role cannot create it alone.
- EXECUTE could not be withdrawn from the application role because the webhook is public and runs with this role.
- The encrypted secret for a GitHub repository no longer leaves the lookup-by-name function before signature verification (migration 9399): the function returns id, full_name and active only, and the secret is read via github_repo_secret inside an independent signed context (github_webhook_lookup).
