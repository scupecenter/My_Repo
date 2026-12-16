## CI: a job that renders an Arabic PDF with Chromium and its fonts (moved out of the Report Center re-land)

### إضافة
- Workflow job `pdf-engine` in `.github/workflows/ci.yml`: installs the PDF engine with the installer script, renders an Arabic page and checks the file (font and text). Actions pinned by commit (S-5). The job itself (30 added lines, no other workflow change) is carried by #3540, split from this PR; this PR carries only this changelog fragment, so the job is not duplicated here. Merge this fragment after #3540.
- مهمة CI جديدة تتحقق من ترجمة صفحة عربية إلى PDF (المحرك والخطوط)؛ المهمة نفسها في الحاملة #3540، وهذه الحاملة تحمل جزء سجل التغيير فقط حتى لا تتكرر المهمة. تُدمج بعد #3540.

### مفتوح
- Touches `.github/workflows/ci.yml` (in #3540): held for Ahmed's OK before merge. Never merge without it.
