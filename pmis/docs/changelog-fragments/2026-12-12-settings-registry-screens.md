# 0.15.10181 — Settings registry screens

The three keys declared `no screen` (`require_mfa`, `notify_admins.cooldown_minutes`,
`imports.master_order_status_derived`) get admin cards in Security > Passkeys, Alerts > Policy and
Data > Imports, written through the one write door with a reason, If-Match, declared validation,
confirmation and step-up; defaults unchanged. A dedicated Settings Registry screen (Data > Registry)
lists and searches every declared key with its scopes, default, current value, layers and where-used
consumers and edits a layer through the same door, sensitive values masked. Seed declarations verified
against the live files are filled in; keys with no dedicated door/screen are declared with the engine
door and the registry screen, and the missing system-values keys are registered.
