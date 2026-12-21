# ARCH46-22 identity RLS read (99996)

The ten identity/assignment tables keep enabled+forced RLS and their
SELECT policy is now scoped (seeding, definer/identity/migrator owners,
or an app session carrying a transaction identity context) instead of
the nominal USING (true) from 12315. No identity context reads nothing.
tools/check-rls.mjs refuses a new nominal identity policy.
