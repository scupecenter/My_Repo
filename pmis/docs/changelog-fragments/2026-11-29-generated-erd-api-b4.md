## 2026-11-29 (Docs-B4)
**إضافة**
- مخطط علاقات الجداول (docs/generated/erd.md) ومرجع الـ API (api.md وapi.html) يُولَّدان تلقائياً من schema.prisma وcontracts/openapi.yaml بالأداة tools/docs/gen-docs.py. فحص في CI يفشل إذا لم تُحدَّث الملفات.
