# Diagram two-way relations, batch B (API)

One-direction ownership for the remaining folder pairs, no behaviour change:
new-device/passkeys/webauthn move to `auth/`, the BI source to `bi/`, site-map to
`sites/`, geo to `documents/`, task-view to `documents/`, users repo to `me/`,
site-master columns/sections to `views/`; the shared kernel (request context,
session context, auth types, decorators, env fallback, template sheet names)
moves to `common/` with re-export shims where importers stay; the transaction
interceptor moves to `auth/`; db-backed common helpers move to `db/`; upload
guard/interceptor move to `imports/`; automation flows move to `jobs/`; and the
savepoint SQL door becomes `DbCallService` in `db/`, used by registers and
document-text alike.
