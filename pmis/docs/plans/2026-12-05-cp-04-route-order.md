# Plan: CP-04 route order on Daily Plan
1. Route planner panel from the More menu (nearest next, existing RoutePlanner). Done.
2. Rows ordered by route: toggle in the More menu, view preference `dailyPlan.byRoute`, default site-code order, client side only. Done.
3. Tests in `pages/dailyPlan.test.tsx`; spec `docs/specs/cp-04-route-order.md`; HANDOVER row; Arabic fragment.
Out of scope: server ORDER BY, depot setting (the first site starts the route, as on the site map).
