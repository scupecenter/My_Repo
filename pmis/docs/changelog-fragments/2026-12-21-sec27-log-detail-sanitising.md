# SEC27-7: security-log detail sanitising, migration 12246 repair (#1355)

- The one security-log writer sanitises its free-form detail before storing: secret-shaped keys are
  dropped at any depth and string/key/depth/array sizes are bounded, so no caller can persist a
  secret into the log by passing it in a detail object.
- Repair: migration 12246 had one extra closing parenthesis that failed a fresh database build;
  the Prisma migration and its db/sql mirror are fixed identically.
