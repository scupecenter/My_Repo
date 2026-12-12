## 2026-12-08: تثبيت actions/checkout على الإصدار الصحيح v4.4.0 (actions/checkout re-pinned to the real v4.4.0)
**أمان**
- كانت أسطر `actions/checkout` في `ci.yml` و`security.yml` (9 أسطر) مثبتة على التجزئة `3d3c42e5...` وهي في الحقيقة وسم v7 بينما التعليق يقول v4. أُعيد التثبيت على تجزئة الوسم v4.4.0 (`11d5960a326750d5838078e36cf38b85af677262`، مأخوذة من `git ls-remote` للمستودع الرسمي) والتعليق صار `# v4.4.0`.
- EN: the 9 actions/checkout lines in ci.yml and security.yml were pinned to 3d3c42e5..., which is the v7 tag while the comment said v4. They are now pinned to the commit of tag v4.4.0 (11d5960a326750d5838078e36cf38b85af677262, read with git ls-remote from github.com/actions/checkout) and the comment says v4.4.0. No other workflow change.
