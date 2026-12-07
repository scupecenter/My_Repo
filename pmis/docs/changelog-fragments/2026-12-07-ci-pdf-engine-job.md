## CI: a job that renders an Arabic PDF with Chromium and its fonts (moved out of the Report Center re-land)

### إضافة
- Workflow job `pdf-engine` in `.github/workflows/ci.yml`: installs the PDF engine with the installer script, renders an Arabic page and checks the file (font and text). Actions pinned by commit (S-5). Lines identical to the ones carried by the Report Center re-land (#1840), moved here so that stack does not wait on a workflow review.
- مهمة CI جديدة تتحقق من ترجمة صفحة عربية إلى PDF (المحرك والخطوط)؛ نُقلت من حزمة مركز التقارير كي لا تنتظر مراجعة ملف سير العمل.

### مفتوح
- Touches `.github/workflows/ci.yml`: held for Ahmed's OK before merge.
