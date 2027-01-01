## إزالة أسطر REVOKE مكررة في app_grants.sql

### تعديل

- حذف عشرة أسطر REVOKE مكررة (شكل sham_app فقط) من pmis/db/sql/app_grants.sql؛ الأسطر الثنائية (sham_app, pmis_app) التالية لها تغطيها بالكامل، فلا يتغير أي منح فعلي.
