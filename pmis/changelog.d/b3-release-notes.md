kind: إضافة
title: ملاحظات الإصدار من ملفات التغيير
- مجلد changelog.d: ملف لكل تغيير بدل تحرير CHANGELOG.md مباشرة، فلا تتعارض طلبات الدمج.
- tools/release/release-notes.sh يبني ملاحظات الإصدار ويحدّث CHANGELOG.md وVERSION وdocs/releases ويحذف الملفات.
- فحص في CI لصيغة الملفات واختبار للأداة.
