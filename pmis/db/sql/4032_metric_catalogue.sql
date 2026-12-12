-- 4032 (unification U-23, contract 0.15.4032): the metric catalogue, step 1. A function, no table.
--
-- WHY. The same question is answered by several endpoints with its own definition (time spent in a state: state-durations, time-in-state, stage-times; open
-- and late work: workload). Nobody can see in one place what a figure means, who may read it, or that two screens show the same thing. The pattern is
-- progress_rag_catalogue() (572): the list lives in SQL, one function.
--
-- WHAT THIS ADDS. metric_catalogue() returns, as jsonb, one entry per metric of the reports and dashboard family that is already built:
--   code, family, question (the group of metrics that answer the same question), label_en, label_ar, unit, definition, scope (what the figure counts),
--   permission (the views the endpoint already requires), period (the parameters that limit it), consumers (the endpoints that serve it).
-- It DESCRIBES the endpoints as they are. No endpoint, figure, permission or definition changes. Later steps make each consumer read its definition from the
-- catalogue, one family at a time (time spent in a state first).
-- IMMUTABLE and definer-owned like progress_rag_catalogue(); executable by the application role (a static list, no data).

CREATE OR REPLACE FUNCTION metric_catalogue() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT '[
    {"code":"state_durations","family":"reports","question":"time_in_state","label_en":"Working days per state (median and P85)","label_ar":"أيام العمل في كل حالة (الوسيط و P85)","unit":"working_days",
     "definition":"Completed stays only: a stay runs from one recorded approved transition to the next one of the same entity. Admin-override transitions are left out.",
     "scope":"Per stage (tasks) or per register (records), per region the caller may see.","permission":["reports.view","sites.view","register module view for records"],
     "period":["entity_type","region_id"],"consumers":["/reports/state-durations"]},
    {"code":"time_in_level","family":"reports","question":"time_in_state","label_en":"Time in each level per person or team","label_ar":"الوقت في كل مستوى لكل شخص أو فريق","unit":"working_days",
     "definition":"Completed visits only, attributed to the person who handled them.",
     "scope":"Tasks in the regions both the reports and the sites grants cover.","permission":["reports.view","sites.view"],
     "period":["group_by","region_id","stage_code","from","to"],"consumers":["/reports/time-in-state"]},
    {"code":"stage_times","family":"reports","question":"time_in_state","label_en":"The slowest stages across sites","label_ar":"أبطأ المراحل عبر المواقع","unit":"days",
     "definition":"Per stage: finished stages (count, average, 85th percentile, worst), open ones (count, average age), ranked by the average of the finished ones; plus the 25 slowest site and stage pairs.",
     "scope":"The caller regions.","permission":["sites.view"],"period":["region_id"],"consumers":["/reports/stage-times"]},
    {"code":"workload","family":"reports","question":"open_and_late_work","label_en":"Open and late tasks per holder","label_ar":"المهام المفتوحة والمتأخرة لكل حامل","unit":"tasks",
     "definition":"A claimed task counts for its claimant; an unclaimed one for everyone who could act on its level. Late means the SLA is past its maximum. A level nobody can hold is counted under no_holder.",
     "scope":"The regions both the reports and the sites grants cover.","permission":["reports.view","sites.view"],"period":["region_id","stage_code"],"consumers":["/reports/workload"]},
    {"code":"issues_trend","family":"dashboard","question":"issues_flow","label_en":"Issues opened against closed per week","label_ar":"المشاكل المفتوحة مقابل المغلقة أسبوعياً","unit":"issues_per_week",
     "definition":"Issues opened and issues closed in each of the last weeks.","scope":"The caller regions.","permission":[],"period":["weeks"],"consumers":["/dashboard/issues-trend"]},
    {"code":"progress_curve","family":"dashboard","question":"progress","label_en":"The progress curve from task data","label_ar":"منحنى التقدم من بيانات المهام","unit":"points",
     "definition":"Progress computed from the task data, week by week.","scope":"One region or all the caller regions.","permission":[],"period":["region_id","weeks"],"consumers":["/dashboard/progress-curve"]},
    {"code":"data_quality","family":"reports","question":"data_quality","label_en":"Data quality checks","label_ar":"فحوص جودة البيانات","unit":"rows",
     "definition":"Read-only checks (required site fields empty, dates out of order, site without contractor, orphan ids, missing photos); rows name the site and what is wrong, never a field value.",
     "scope":"The regions of the caller.","permission":["sites.view","settings view for orphan_ids"],"period":["check","region_id"],"consumers":["/reports/data-quality"]}
  ]'::jsonb);
END $$;
COMMENT ON FUNCTION metric_catalogue() IS 'U-23 (4032): what each built metric means, who may read it, what limits it and which endpoints serve it. Describes the endpoints; changes none.';

DO $$
BEGIN
  ALTER FUNCTION metric_catalogue() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION metric_catalogue() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION metric_catalogue() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION metric_catalogue() TO pmis_app;
  END IF;
END $$;
