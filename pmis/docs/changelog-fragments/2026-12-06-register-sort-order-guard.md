## Register sort-order guard (check-register-sort-orders.py)

### إضافة
- فحص ثابت سريع في وظيفة Installer يرفض أي sort_order مكرر في `register_definitions` ما لم يكن توأمًا معلنًا (quality / quality_te)، قبل تشغيل مجموعة اختبارات API الكاملة.

### Rollout
- Applies to: CI only (new static check, no database, table or permission change). No product behaviour change.
