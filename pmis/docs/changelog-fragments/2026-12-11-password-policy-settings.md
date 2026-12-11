# Password policy settings (migration 9638, audit gap #14)

The password rules are no longer hardcoded: a System Admin sets them in Settings > Security > Password policy — minimum and maximum length, the complexity classes (upper-case, lower-case, digit, symbol), and expiry in days (off = never). Saving needs a reason and step-up, and is audited. The live policy applies at once to every new password (change, reset, temporary password); an expired password asks the user to change it at the next sign-in. Defaults are today's behaviour (12 to 128 characters, no complexity, no expiry).
