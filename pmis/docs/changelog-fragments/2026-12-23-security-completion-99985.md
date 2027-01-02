# Security completion (99985)

Per-secret permissions with rotation wired for every sealed store, build-trigger
rate limits with failed-attempt audit, signed mail bounce/complaint webhook with
suppression before sending, and AI human-in-the-loop with no silent sensitive
execution. All new switches off or at safe defaults.
- Build dispatch completion: exact-origin `server_url` allowlist enforced on the dispatch door and at bake time in both mobile workflows (fail closed), and a step-up, audited verify door proving the stored token is a fine-grained PAT with Actions read/write on the one configured build repository and nothing else.
