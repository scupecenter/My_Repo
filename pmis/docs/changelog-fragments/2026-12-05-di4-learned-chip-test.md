---
ar: اختبار يثبت علامة «مُتعلَّم» على المرادفات التي حفظها طابور المراجعة
en: A test now pins the Learned chip on aliases kept from the review queue
---
Test only, no behavior change. The DI-4 learned mappings are already on main (migration 5061, PR #892). This adds the web test that an alias with `source` `learned` shows the "Learned" chip and a typed alias does not. No migration, no contract change, no permission change.
