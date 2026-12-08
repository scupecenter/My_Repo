## security: file_limits_json and job_hours_json need a signed-in actor or the boot job (migration 9468)

### أمان
- The two settings readers (`file_limits_json`, `job_hours_json`) answered any session. They now need a signed-in person, or the signed boot job (`boot_config`) that loads the limits before any session exists. The gate is its own migration 9468; the applied migrations 2771 and 2772 are unchanged. Tighten-only, same bodies, owner and grants as before. Mirror `db/sql/9468_boot_config_gates.sql` identical to the prisma migration.
