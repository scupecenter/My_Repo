-- 9647_pmo_telecom_metrics: the telecom metrics dictionary in the one shared dictionary
-- (pmo_metric_definitions, 9645) plus the owner/team/go-live project fields the rollup
-- carries (P1 points 14 and 13; rules in pmo-foundation/telecom-metrics.rules.ts).
-- Mirror: prisma/migrations/9647_pmo_telecom_metrics/migration.sql (byte-identical).
--
-- WHAT THIS ADDS.
--   1. Twelve telecom definitions, bilingual (name_en/name_ar), formula in words:
--      On-Air planned/actual/rate/forecast, grid_power ready, optical_fiber ready,
--      CW complete, TE complete, HOTO complete, cost per On-Air site, contractor
--      On-Air share and contractor late sites. cost_per_on_air is seeded NOT
--      recomputable with its dependency named until finance cost lands; no number
--      is invented. The unit check gains 'currency' for it.
--   2. projects.owner_user_id / team_code / go_live_date (nullable, admin-set; the
--      same guarded columns as the matching carrier in #3870, whichever carrier lands first wins,
--      the other is a no-op). Unset stays null.
--   3. The settings document pmo.telecom_metrics, off by default, holding the
--      forecast horizon and trailing-rate window the dictionary surface reads.
-- RESET. Definitions, columns and the setting are configuration (KEEP).
-- Numbered 9647 so it runs after 9645 in lexicographic migration order.

ALTER TABLE public.pmo_metric_definitions DROP CONSTRAINT IF EXISTS pmo_metric_definitions_unit_check;
ALTER TABLE public.pmo_metric_definitions
  ADD CONSTRAINT pmo_metric_definitions_unit_check CHECK (unit IN ('count', 'percent', 'ratio', 'days', 'sites', 'currency', 'score'));

INSERT INTO public.pmo_metric_definitions (key, name_en, name_ar, formula, unit, scope, recomputable, dependency) VALUES
  ('on_air_planned', 'On-Air planned', 'المخطط للربط On-Air', 'Sites whose planned On-Air date is on or before the reference date, in scope.', 'count', 'all', true, NULL),
  ('on_air_actual', 'On-Air actual', 'المنجز للربط On-Air', 'Sites whose actual On-Air date is on or before the reference date, in scope.', 'count', 'all', true, NULL),
  ('on_air_rate_pct', 'On-Air rate', 'نسبة إنجاز الربط On-Air', '100 times On-Air actual over On-Air planned; 0 when nothing is planned yet.', 'percent', 'all', true, NULL),
  ('on_air_forecast', 'On-Air forecast', 'توقع الربط On-Air', 'Actual plus the trailing weekly On-Air rate times the forecast horizon in weeks, capped at the planned total.', 'count', 'all', true, NULL),
  ('grid_power_ready_pct', 'Grid power ready', 'جاهزية طاقة الشبكة', '100 times sites with the grid_power scope complete over sites with grid_power in scope.', 'percent', 'all', true, NULL),
  ('optical_fiber_ready_pct', 'Optical fiber ready', 'جاهزية الألياف الضوئية', '100 times sites with the optical_fiber scope complete over sites with optical_fiber in scope.', 'percent', 'all', true, NULL),
  ('cw_complete_pct', 'CW complete', 'اكتمال الأعمال المدنية CW', '100 times sites with civil works complete over sites with civil works in scope.', 'percent', 'all', true, NULL),
  ('te_complete_pct', 'TE complete', 'اكتمال الأعمال الفنية TE', '100 times sites with technical engineering complete over sites with TE in scope.', 'percent', 'all', true, NULL),
  ('hoto_complete_pct', 'HOTO complete', 'اكتمال التسليم والاستلام HOTO', '100 times sites handed over and taken over over sites due for handover.', 'percent', 'all', true, NULL),
  ('cost_per_on_air', 'Cost per On-Air site', 'تكلفة الموقع المربوط On-Air', 'Recognised delivery cost in scope over On-Air actual; null until finance cost lands.', 'currency', 'all', false, 'finance cost carrier'),
  ('contractor_on_air_share_pct', 'Contractor On-Air share', 'حصة المقاول من الربط On-Air', '100 times On-Air sites delivered by the contractor over On-Air actual in scope.', 'percent', 'all', true, NULL),
  ('contractor_late_pct', 'Contractor late sites', 'مواقع المقاول المتأخرة', '100 times contractor sites past their planned On-Air date and not yet On-Air over contractor sites due.', 'percent', 'all', true, NULL)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL;
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS team_code text CHECK (team_code IS NULL OR char_length(btrim(team_code)) BETWEEN 1 AND 60);
ALTER TABLE public.projects ADD COLUMN IF NOT EXISTS go_live_date date;
CREATE INDEX IF NOT EXISTS projects_owner_user_idx ON public.projects (owner_user_id);

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.telecom_metrics',
  '{"enabled":false,"forecast_horizon_weeks":4,"trailing_rate_weeks":4,"show_not_recomputable":true}'::jsonb,
  'Telecom metrics dictionary surface (migration 9647): forecast horizon and trailing-rate window. Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;
