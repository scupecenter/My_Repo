# Release package / حزمة الإصدار

EN: A tagged release (`v*`) contains the built API and web under
`release/product/`, the offline bundle under `release/offline-bundle/`,
contracts, infra and the installer, an SPDX SBOM, the trust bundle,
`images.json` with the API/web images by digest, `manifest.json` and
`SHA256SUMS` over every file. The workflow refuses REPLACE trust keys,
fails on any build failure, and installs the artifact on a clean
runner before the draft is accepted; one changed byte fails checksum
verification. The draft is unsigned: the vendor signs offline with
`tools/vendor/sign-release.sh` (key custody is the owner's decision).

AR: يحتوي الإصدار الموسوم (`v*`) على واجهة البرمجة والويب المبنيين
في `release/product/`، وحزمة عدم الاتصال في `release/offline-bundle/`،
والعقود والبنية والمثبّت، وقائمة مكونات SPDX، وحزمة الثقة، وملف
`images.json` بصور الواجهة والويب ببصمتها، و`manifest.json` و
`SHA256SUMS` لكل ملف. يرفض سير العمل مفاتيح الثقة المؤقتة REPLACE،
ويفشل عند أي فشل بناء، ويثبّت الحزمة على مشغّل نظيف قبل قبول
المسودة؛ وتغيير بايت واحد يُفشل التحقق. المسودة غير موقعة: يوقّع
المورّد دون اتصال بـ `tools/vendor/sign-release.sh` (حفظ المفتاح قرار
المالك).
