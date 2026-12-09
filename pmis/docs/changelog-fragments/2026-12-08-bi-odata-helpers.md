## 2026-12-08 (M208): مساعدات OData للقراءة فقط لخلاصة BI (بلا نقطة وصول جديدة)
**إضافة.** وحدة `bi/odata.ts` دوال نقية للقراءة فقط: خيارات الاستعلام `$top` و`$skip` و`$select` و`$orderby` و`$count` وجزء من `$filter`، ووثيقة الخدمة و`$metadata` (فضاء الأسماء `Sham.Bi`). أي خيار غير مدعوم يُرجع 400 مع تسمية الخيار. لم تُربط بعد بأي نقطة وصول، فلا يتغير سلوك `/bi`، ولا عقد ولا هجرة ولا أذونات؛ مع اختبار وحدة `bi-odata.test.ts`.

## 2026-12-08 (M208): read-only OData helpers for the BI feed (no new endpoint)
**Added.** The module `bi/odata.ts` holds pure read-only functions: the query options `$top`, `$skip`, `$select`, `$orderby`, `$count` and a `$filter` subset, the service document and `$metadata` (namespace `Sham.Bi`). An unsupported option answers 400 naming the option. They are not wired to any endpoint yet, so `/bi` behaves as before; no contract, migration or permission change. Unit test `bi-odata.test.ts`.
