## 2026-12-02: توحيد أسماء نسخ SQL المطابقة للترحيلات
**تعديل**
- إعادة تسمية `db/sql/1154_dependent_register_links.sql` إلى `1155_dependent_register_links.sql` و`db/sql/1166_level_engine_overview.sql` إلى `1167_level_engine_overview.sql` و`db/sql/759_expiry_radar_screen.sql` إلى `760_expiry_radar_screen.sql` ليطابق الاسمُ رقمَ الترحيل. تحديث سطر الرأس في ملفّي 1155 و1167 وترحيليهما (تعليق فقط، النص التنفيذي لم يتغير)؛ أما زوج 0760 فلا يحمل سطر مرآة، فاقتصر الأمر على إعادة التسمية، وكل زوج ما زال مطابقًا بايتًا ببايت (cmp). إضافة خطوة فحص عند الدمج إلى `docs/ops/deploy-and-migrations.md`.
