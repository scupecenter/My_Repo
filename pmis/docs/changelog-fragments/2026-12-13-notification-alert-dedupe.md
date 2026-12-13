# Repeated-alert grouping (9653)

- تجميع التنبيهات المتكررة للحالة نفسها داخل نافذة قابلة للضبط على مسار الإشعارات المركزي، مع مفاتيح تجميع يختارها المسؤول. معطّل افتراضيًا، والتنبيهات العاجلة والتصعيد المطلوب يتجاوزان التجميع دائمًا ولا يُحذفان أبدًا.
- Repeated same-state alerts are grouped inside a configurable window on the central notifications path, with admin-chosen grouping keys (contract 0.15.9653). Off by default; urgent alerts and required escalation always bypass grouping and are never suppressed. Settings > Alerts shows the delivered/grouped metrics with zero lost escalation.
