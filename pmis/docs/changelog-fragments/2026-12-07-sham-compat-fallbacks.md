## 2026-12-07 | One-release fallbacks for legacy cookie and header names

### تعديل
- الخادم يقرأ `pmis_session` و`pmis_2fa` كبديل لإصدار واحد، ولا يكتبها. تسجيل الخروج يمسح الاسمين.
- الخادم يقبل `X-Pmis-Live` و`X-Pmis-Screen` كبديل لـ `X-Sham-Live` و`X-Sham-Screen`. `X-Sham-Live` و`X-Sham-Screen` لهما الأولوية عند إرسال الاسمين معا.

### Changed
- The API reads `pmis_session` and `pmis_2fa` as fallbacks for one release. It never sets them. Logout clears both session cookie names.
- The API accepts `X-Pmis-Live` and `X-Pmis-Screen` as fallbacks for `X-Sham-Live` and `X-Sham-Screen`. `X-Sham-Live` and `X-Sham-Screen` take priority when both are sent.
- Remove the fallbacks in the next release.
