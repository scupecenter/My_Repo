EN: Add dependency-cruiser and Madge as dev tools in pmis/tools/depgraph, with a CI workflow whose existing findings are a shrink-only baseline (a new circular chain, real orphan, or broken internal import fails the run) that draws the API and web module relations (Mermaid diagram, full JSON graph, circular chains, orphan modules, summary counts) into pmis/docs/dev/dependency-graph and uploads it as an artifact, so the effect of a change is visible before it is made.

AR:
إضافة dependency-cruiser وMadge كأدوات تطوير في pmis/tools/depgraph، مع workflow في CI للتقارير فقط يرسم علاقات وحدات API والويب (مخطط Mermaid، ومخطط JSON كامل، والسلاسل الدائرية، والوحدات اليتيمة، وعدّادات الملخص) في pmis/docs/dev/dependency-graph ويرفعه كأثر، فيظهر أثر أي تعديل قبل تنفيذه.
