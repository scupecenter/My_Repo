EN: The BI dataset-source contract has one owner and one direction: the composite source in
`bi/bi-dataset-source.ts` (with the `since` watermark) serves the PMO source from `bi/pmo-bi.source.ts`
through the BI feed wiring; the #3957 union keeps that single owner instead of adding a second copy
under `common/`. No behaviour change.

AR:
عقد مصدر مجموعات بيانات BI له مالك واحد واتجاه واحد: المصدر المركّب في
`bi/bi-dataset-source.ts` يخدم مصدر PMO عبر توصيل تغذية BI، واتحاد #3957 يبقي هذا المالك
الواحد دون نسخة ثانية. بلا تغيير في السلوك.
