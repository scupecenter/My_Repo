# Conditional trust slices (items 4,6,7,16,17,20,21)

Key registry/rotation by purpose, optional HSM/KMS provider (fail closed), VC for a named external consumer, licence/update key separation, Excel legacy deadline, mobile device revocation with wipe report, OAuth service clients with quota and idempotency. Each slice is settings-gated.

Contract 0.15.12524 adds the seven /trust/* doors. Row security: the app role writes only through actor-gated policies with column grants naming the columns each door touches; the OAuth client secret hash is write-only for the app role and verified by the definer function `trust_oauth_client_verify`, never read back. All four tables are KEEP in the project data reset.
