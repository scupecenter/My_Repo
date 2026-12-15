EN: Move the shared background-job gate from jobs/ to common/ so settings and every scheduled loop ask gated() from the lower common layer instead of importing jobs, while the job registry door stays where it is; one owner, one direction, no behaviour change.

AR:
نقل بوابة المهام الخلفية المشتركة من jobs/ إلى common/ لكي تسأل الإعدادات وكل الحلقات المجدولة دالة gated() من طبقة common الأدنى بدل استيراد jobs، مع بقاء باب سجل المهام في مكانه؛ مالك واحد واتجاه واحد بلا تغيير في السلوك.
