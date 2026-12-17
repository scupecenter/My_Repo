EN: Move the shared key parsers and the signed session context to common/ (enc-key, master-keys, session-context) so config reads them from the lower common layer instead of importing auth, documents and db; one owner, one direction, no behaviour change.

AR:
نقل محللات المفاتيح المشتركة وسياق الجلسة الموقّع إلى common/ لكي تقرأها الإعدادات من طبقة common الأدنى بدل استيراد المصادقة والمستندات وقاعدة البيانات؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
