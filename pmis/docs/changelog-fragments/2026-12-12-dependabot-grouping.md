## 2026-12-12: Dependabot grouping fixed first; TypeScript pinned out of auto-upgrade until 7.1 (M5-10)
**تغيير إعدادات فقط — لا ترقية حزم في هذا الطلب**
- قُسّم `.github/dependabot.yml` الذي كان يجمع كل شيء في مجموعة `all-updates` واحدة (ترقية رئيسية كاسرة واحدة كانت تحجز كل الترقيات الآمنة) إلى مجموعة `patch-minor` (ترقيات تصحيحية وصغيرة تُدمج بسرعة) ومجموعة مستقلة لكل ترقية رئيسية: NestJS 12 وdotenv 18 في API، وReact 19 وi18next 27 وTailwind 4 وjest-dom 8 وjsdom 31 في الويب.
- TypeScript يبقى 5.9.3 ومستثنًى من الترقية الآلية (`ignore: typescript >=6`) حتى يستقر 7.1 (لا واجهة برمجية في 7.0 وtypescript-eslint غير متوافق معه)؛ ترقية TypeScript طلب مستقل وحدها أبدًا ولا تُدمج مع ترقية رئيسية أخرى.
- الترقيات نفسها تأتي بعد هذا الإصلاح في M5-11..M5-16 بالترتيب، وكل مرحلة طلب مستقل بـ CI أخضر على نفس الرأس.
