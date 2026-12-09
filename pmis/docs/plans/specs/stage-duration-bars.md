# N-007: stage duration bars in the site timeline

Scope: `SiteGantt` draws, for each dated stage, a bar from the date of the stage before it (the latest dated one) to its own date, with the number of days. The first dated stage has no bar. A per-viewer switch (default on) is remembered in the browser (`pmis.site.gantt.bars`).

Not covered by design: no API, migration, setting or permission; nothing is saved on the site. The bar is derived from dates already on the timeline (`lib/gantt.ts`, tested in `gantt.test.ts` and `SiteGantt.test.tsx`).
