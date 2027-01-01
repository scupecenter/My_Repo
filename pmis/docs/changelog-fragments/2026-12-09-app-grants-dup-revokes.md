## 2026-12-09: حذف 10 أسطر REVOKE مكررة من app_grants.sql
**لا تغيير في الصلاحيات.** كل سطر من الأسطر العشرة (REVOKE ... FROM sham_app) له سطر مطابق بعده (FROM sham_app, pmis_app). حُذفت المكررات فقط.

- EN: housekeeping, no rights change. Removed ten single-role REVOKE lines in app_grants.sql; each has an identical dual-role line (FROM sham_app, pmis_app) right after it, so the resulting grants are the same.
