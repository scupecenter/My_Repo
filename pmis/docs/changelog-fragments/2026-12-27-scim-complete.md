# SCIM completeness (package 14, carrier #3895)

SCIM stays OFF by default and is activated only from Settings > Integrations
(Arabic/English): central catalog template, issuer/system name, conflict
policy, custom field mapping and the imposed secret fingerprint. The sealed
token is never returned and never read from the environment. Test/Verify
proves enabled + sealed token + fingerprint + the real list door. Full delete
removes the setting, sealed secret and identity/group links (reason audited,
provisioned accounts disabled). Native SCIM 2.0 Users/Groups: pagination,
filter, sort, attribute projection, etags, PATCH, Bulk, actual DELETE,
discovery. Inbound pushes are idempotent by external_id (dedupe), applied to
local users/groups through the signed-job doors with FKs, audit log and the
one integration outbox; no outbound call is made, so no SSRF surface is added.
RBAC (System Admin) and FORCE RLS on the settings/identity tables.
