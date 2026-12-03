## 2026-11-29 (Cleanup-A): إزالة ملفات ميتة وأدوات المساعد المحلية
- **تعديل:** حُذفت ملفات غير مستخدمة ولا يشير إليها أي ملف: `contracts/openapi.yaml.orig`، ثلاثة سكربتات `apps/web/shot-dash-*.cjs`، مجلد `build/` في الجذر (سكربتات بايثون قديمة لبناء الجداول)، ملف `docs/review/document-drafts-stages-4-10.xlsx`.
- **تعديل:** نُقل `docs/plans/ui-review/P9-warehouse.md` إلى `docs/plans/`.
- **تعديل:** أُزيل `.claude/` و`.mcp.json` من المستودع وأُضيفا إلى `.gitignore` (أدوات محلية للمساعد وليست جزءًا من النظام).
- **مفتوح:** بقي `docs/reference/GSDN_User_Manual.html` (يُعدَّل في طلب مفتوح) و`docs/reference/legacy-dashboard` وملف المخطط `GSDN_Workspace_Blueprint_v1.1.html` لأن المواصفات تستشهد بهما؛ ونقل `CLAUDE.md` و`ORCHESTRATION.md` إلى `docs/dev` يُنفَّذ في طلب مستقل لكثرة الإحالات إليهما.
