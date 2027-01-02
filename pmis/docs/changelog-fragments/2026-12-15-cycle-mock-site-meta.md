EN: Break the mocks/db -> mocks/warehouseData -> mocks/sites -> mocks/db dependency cycle by moving the deterministic mock site identity (siteMeta, siteIdOf) unchanged into a leaf module (mocks/siteMeta.ts); mocks/sites re-exports them and warehouseData imports the leaf directly. No behaviour change.

AR:
كسر دورة الاعتماد في بيانات المحاكاة بين قاعدة البيانات والمخزن والمواقع بنقل هوية الموقع الوهمي دون تغيير إلى وحدة مستقلة، مع بقاء إعادة التصدير كما هي. لا تغيير في السلوك.
