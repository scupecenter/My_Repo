EN: Move the shared site-coordinate bounds and SQL test from dashboard/site-map to common/site-coordinates so sites reads HAS_COORDINATES from the lower common layer instead of importing dashboard, while the dashboard map keeps using the same rule; one owner, one direction, no behaviour change.

AR:
نقل حدود إحداثيات الموقع واختبار SQL المشترك من dashboard/site-map إلى common/site-coordinates لكي تقرأ المواقع HAS_COORDINATES من طبقة common الأدنى بدل استيراد dashboard، مع بقاء خريطة لوحة المعلومات على القاعدة نفسها؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
