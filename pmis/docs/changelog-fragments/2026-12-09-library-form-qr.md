## feat: رمز QR على النماذج المولّدة من المكتبة

### إضافة
- The QR spot in the margin of a generated Library form is filled: an SVG data URI that holds the link to the Library archive filtered to the form number (the number as text when the application address is not set). A preview stays blank. No endpoint, setting or migration change.
- `qrcode` added to `apps/api` (same version as the web app, lockfile updated; `@types/qrcode` as a dev dependency).
