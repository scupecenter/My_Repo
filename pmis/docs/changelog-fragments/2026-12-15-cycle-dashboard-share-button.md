EN: Break the DashboardShare -> Dashboard -> DashboardShare dependency cycle by moving ShareDashboardButton and shareParamsOf unchanged into components/DashboardShareButton.tsx; Dashboard imports the button from there and DashboardShare re-exports them for existing importers. No behaviour change.

AR:
كسر دورة الاعتماد بين مشاركة لوحة المعلومات واللوحة نفسها بنقل زر المشاركة ومعلمات الرابط دون تغيير إلى وحدة مستقلة، مع بقاء إعادة التصدير كما هي. لا تغيير في السلوك.
