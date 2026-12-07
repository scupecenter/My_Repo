## 2026-12-07 | Sham rename: one-release fallbacks for the old cookie and header names

### تعديل
- الخادم يقرأ أسماء الكوكيز القديمة `pmis_session` و`pmis_2fa` كبديل للأسماء الجديدة لإصدار واحد، ولا يكتبها. تسجيل الخروج يمسح الاسمين.
- الخادم يقبل الرأسين القديمين `X-Pmis-Live` و`X-Pmis-Screen` كبديل لـ `X-Sham-Live` و`X-Sham-Screen`. الاسم الجديد له الأولوية.

### Changed
- The API reads the old cookie names `pmis_session` and `pmis_2fa` as fallbacks for one release. It never sets them. Logout clears both session cookie names.
- The API accepts `X-Pmis-Live` and `X-Pmis-Screen` as fallbacks for `X-Sham-Live` and `X-Sham-Screen`. The new name wins when both are sent.
- Remove the fallbacks in the next release.
