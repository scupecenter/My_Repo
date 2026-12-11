## 2026-12-11 (GridPowerOpticalFiberSettings): إعدادات الطاقة والألياف باسمين عامين (الهجرة 9641)

**تعديل**
- إعدادات GECOL/HLC صارت `grid_power` / `optical_fiber`: صفحتا الإعدادات (`GridPowerOrderWarnings` و`GridPowerOpticalFiberCounts`) والخدمتان والمسارات (`/settings/grid-power-order-warnings` و`/reports/grid-power-optical-fiber-counts`) ومفاتيح الإعدادات وخرائط السجلات (`grid_power.csv` و`optical_fiber.csv`). الهجرة 9641 تنقل قيمة الإعداد المخزنة من `gecol.order_warnings` إلى `grid_power.order_warnings` وتعيد تسمية دوال الإعدادات (`grid_power_order_warnings_json` و`admin_save_grid_power_order_warnings`)، وهي آمنة سواء طُبقت قبل الهجرة 7500 أو بعدها.
- لا تغيير في السلوك: التحذيرات والعدّادات تعمل كما هي؛ الأسماء والمسارات الجديدة فقط.

**لم يتغير هنا**
- بيانات السجلات المخزنة (`gecol`/`hlc` و`scope_gecol_power`/`scope_hlc_fiber` وكود التحذير `gecol_order`) تبقى كما هي حتى الهجرة 7500 في #2836؛ وقبول الأسماء القديمة كمدخلات يأتي من `legacy-register-names.ts` في #2836 عند دمجها.
