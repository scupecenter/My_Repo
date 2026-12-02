## 2026-11-29 (S-5): سلسلة الإمداد في التكامل المستمر
**أمان**
- كل إجراءات GitHub في CI مثبّتة ببصمة الالتزام (SHA) بدل الوسم، مع بقاء تحديثات Dependabot الأسبوعية كما هي.
- فحص `npm audit --omit=dev` للتبعيات الإنتاجية يفشل عند درجة high فأعلى، إلى جانب grype.
- قائمة مكونات البرنامج (SBOM بصيغة SPDX) مع ملف بصمات SHA256 تُرفع كأثر بناء عند كل دفع إلى main، لأن وحدة النشر هي نسخة git المثبّتة بـ npm ci على الخادم.
- Also: the semgrep CI image is pinned by digest, and osv-scanner (pinned, checksum-verified) cross-checks npm audit against the OSV database on the production SBOMs.
