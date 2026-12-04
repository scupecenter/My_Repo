## 2026-12-03 — اختبارات حمايات خيار Docker
**إضافة**
- `infra/docker/test-setup-guards.sh` (بلا docker daemon): `setup.sh` يرفض منفذًا غير رقمي واسم خادم بأحرف غريبة ولا يكتب `.env` حينها، ولا يستبدل `.env` موجودًا، و`APP_URL_PORT` يتبع منفذ HTTPS؛ وترتيب البدء في compose (db ثم migrate ثم api ثم web)؛ والمفاتيح مطلوبة من `.env` بلا قيم ثابتة؛ و`.env` في `.dockerignore`. أُضيف إلى خطوة CI نفسها. لا تغيير في ملفات الخيار.
