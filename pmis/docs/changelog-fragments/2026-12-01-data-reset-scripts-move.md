## 2026-12-01 (تنظيم): نقل سكربتات إعادة تعيين بيانات المشروع إلى `pmis/tools/data-reset/` (C-05، البند 2)
**تنظيم**
- نُقلت `reset-project-data.sh` و`reset-project-data-quarantine.sh` و`reset-project-data.sql` من `pmis/infra/scripts/` إلى `pmis/tools/data-reset/`. حُدّثت كل المراجع الحية: اختبار `tests/ops/reset-project-data.test.mjs` ووثيقة `docs/ops/data-reset.md` وتعليق الواجهة في `openapi.yaml` و`schema.d.ts` ونص `single_admin` في ملفي الترجمة وتعليق `data-reset-files.ts`.
- قيمة `via` في سجل التدقيق عند التشغيل من الخادم صارت `tools/data-reset/reset-project-data.sh` (نص في تفاصيل السجل فقط).
- بقيت الإشارة إلى المسار القديم داخل تعليقات الهجرات 0146 و0149 و0151 و0152 و0154 و0370 ومرايا `db/sql` لأن الهجرات المطبّقة لا تُعدَّل.
**مفتوح**
- لا يوجد.
