## Visual accessibility V2-V7, V11: labels, semantics, overflow, bidi, virtual rows

Visual a11y pass on the web app: people sub-tabs use `aria-current`, tab semantics and name-in-label fixes, overflow wrappers on wide tables, bidi isolation for person tags, and the V7 virtual-list owner fix: `useVirtualRows` now gives windowed tables `aria-rowcount` and `aria-rowindex` (register grid, documents grid, security log), so screen readers announce the real list size and position. No API, table, permission or grant change. Test: `useVirtual.test.tsx`.

## إمكانية الوصول البصرية V2-V7 وV11: التسميات والدلالات والتجاوز والاتجاه ثنائي الاتجاه والصفوف الافتراضية

مراجعة إمكانية الوصول في تطبيق الويب: تبويبات الأشخاص الفرعية تستخدم `aria-current`، وإصلاح دلالات علامات التبويب وتطابق الاسم مع التسمية، وإضافة حاويات تمرير للجداول العريضة، وعزل الاتجاه لبطاقات الأشخاص، وإصلاح القوائم الافتراضية V7: صار `useVirtualRows` يوفّر `aria-rowcount` و`aria-rowindex` للجداول المقسّمة إلى نوافذ (شبكة السجل وشبكة المستندات وسجل الأمان)، فيعلن قارئ الشاشة الحجم الحقيقي للقائمة وموضع الصف. لا تغيير في الواجهة البرمجية أو الجداول أو الصلاحيات. الاختبار: `useVirtual.test.tsx`.
