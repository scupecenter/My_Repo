## 2026-11-29: derive store mode (LH-14, migration 1193)
### إضافة
- كل قاعدة قيمة مشتقة بين السجلات لها الآن وضع: «عرض فقط» (كما كان، يُحسب عند القراءة) أو «تخزين» (تُحفظ القيمة وتُحدَّث عند تغيّر سجل الهدف أو المصدر). كل القواعد الحالية تبقى «عرض فقط».
- Each derived-value rule now has a mode: Show only (as before, computed when read) or Store (kept and refreshed when a target or source record changes). All existing rules stay Show only. What a reader sees and the disclosure audit are unchanged.
