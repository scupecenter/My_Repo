# Report layout designer as a settings panel (10280)

- The report layout designer is a settings panel, not a drag-and-drop canvas (ADR 0016 section 7 stays in force): elements (text, image, logo, table, chart, header, footer) are placed by numbered grid rows and columns with spans and z-index, moved with up/down buttons, and edited as a settings list, with a keyboard alternative for every arrangement.
- Migration 10280 seeds the `reports.designer` switch (OFF by default, per role) with the `executive-cover` template, and the `report_layout_designs` table (one versioned layout per report: the author's own, or the shared default written only by a System Admin). Layout changes and switch changes are audited.
- New API `GET/PUT/DELETE /reports/designer/:reportKey` and `GET/PUT /reports/designer/settings`; new web page `/reports/designer/:reportKey` with the element list, print layout (A4/A3/Letter, orientation, margins) and template picker. On a small screen the layout is read-only.
- لوحة إعدادات لتصميم تخطيط التقارير بدل السحب والإفلات: عناصر بمواضع مرقّمة وأزرار نقل، مع قالب جاهز وتخطيط طباعة، ومغلقة افتراضيًا.
