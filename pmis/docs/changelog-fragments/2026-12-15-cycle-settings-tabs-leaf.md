EN: Break the four Settings dependency cycles (Settings with its group page, home, search and sidebar) by moving the SETTINGS_TABS catalogue and its types unchanged into a leaf module (settings/settingsTabs.ts); Settings re-exports them and the sub-pages import the leaf directly. No behaviour change.

AR:
كسر دورات الاعتماد الأربع بين صفحة الإعدادات وصفحاتها الفرعية بنقل فهرس التبويبات وأنواعه دون تغيير إلى وحدة مستقلة، مع بقاء إعادة التصدير كما هي. لا تغيير في السلوك.
