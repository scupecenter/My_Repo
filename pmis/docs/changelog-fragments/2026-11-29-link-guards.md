## 2026-11-29: link guards (LH-11, migration 1292, contract 0.15.1292)
### إضافة
- حماية الروابط: السجل لا يرتبط بنفسه، ولا يظهر نفس السجل في حقلي ربط، ويمكن منع الحلقات. الثلاثة تُضبط لكل نوع رابط من الإعدادات > السجلات > أنواع الروابط (منع الذات والتكرار يعملان افتراضيا، والحلقات مغلقة افتراضيا).
- Settings > Registers > Link types: three switches, `link_to_self`, `link_duplicate` and `link_loop` errors on a register save. Old data are never refused later.
