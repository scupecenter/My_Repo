## fix: SAML pre-session doors check an in-database proof

### تعديل
- DB only (migration 4264, unmerged). `saml_assertion_seen` refuses an unknown or disabled IdP, an empty or oversized assertion id and an expiry outside one day of now, and records a transaction-local proof. `saml_link_user` runs only after that proof for the same IdP in the same transaction, and uses it once. `saml_idp_for_issuer` returns nothing unless the IdP and the SP are enabled. A valid sign-in is unchanged.
- قاعدة البيانات فقط (الترحيل 4264): أبواب SAML قبل الجلسة تتحقق من إثبات داخل قاعدة البيانات؛ لا تغيير على تسجيل دخول صحيح.
