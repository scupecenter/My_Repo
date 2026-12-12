-- 9628_benefits_realization: Benefits Realization Management (PMO-11, Phase 4): the whole BRM module, new.
-- Mirror: db/sql/9628_benefits_realization.sql (kept identical to prisma/migrations/9628_benefits_realization/migration.sql).
--
-- Additive only: no existing table, function, grant or permission changes; no grant is seeded (no permission widening); the Matrix rows are
-- empty in the seed (the convention of 0076 for a new register: the Responsibility Matrix shows the register from its definition and the admin
-- chooses who reads, enters and approves; until then a level with nobody goes to the System Admins' inbox).
--
--   1. Lists BenefitCategory, BenefitStatus and BenefitReviewOutcome (Settings > Dropdown lists: add, rename, reorder, hide; the codes never change).
--   2. Two registers on the generic framework of 0019 (no new table and no new endpoint: the generic register page runs the records, the steps,
--      the levels and the views):
--        benefits_realization — the benefits register: each benefit with its business owner, baseline, target and realization plan (with its
--          milestones and review cadence), its status, its portfolio code and its closure dates. Site-scoped (a benefit belongs to a
--          project/site; sites are the projects — the schema has no projects table), several per site, two approval levels like every register.
--          The benefit code is unique per site among current, non-voided benefits.
--        benefit_reviews — post-closure follow-up: one review per benefit per review date, with the realized value so far, the outcome and the
--          next review date. Tracked after project closure while post-closure follow-up is on.
--   3. The dependency map: declared register_links (0409) — a benefit depends on another benefit (depends_on_benefit_id, self link), on a
--      deliverable of the same site (deliverable_id), and a review links to its benefit (benefit_id, same site). The links show in the Related
--      records panel, get the generic picker and the orphan report without new code; enforce stays false by the 0409 convention (switched on in
--      Settings > Register links after the orphan check) while the row triggers below check existence and same-site on entry.
--   4. The row triggers benefits_realization_rules() and benefit_reviews_rules() (the 0326 deliverables pattern): date order, non-negative
--      values, the portfolio code shape, the linked benefit/deliverable existence and same-site, the per-site benefit-code uniqueness and
--      the one-review-per-benefit-per-date uniqueness (current, non-voided rows, excluding the row itself), no dependency cycle
--      (A depends on B depends on A, walked over current benefits), closure coherence (post-closure follow-up needs a closure date and a
--      next review date before the benefit leaves entry; the closure follows the baseline and the follow-up reviews follow the closure;
--      the target date has no order against the closure, since a benefit is commonly realized after the project closes), and the plan
--      settings of point 5. The next_review_date link trigger (0629) IS seeded here, disabled (enabled = false, the off-by-default
--      convention): benefit_reviews.benefit_id, source field next_review_date, target field next_review_date, so an approved review
--      proposes the benefit's next review date once an admin enables it in Settings > Link triggers. The link_triggers schema permits
--      the seed: its foreign key points at the register_links row written in point 6 and enabled defaults to false.
--   5. The PMO type is a setting, not a hard-coded type and not a feature gate: system_values group `pmo`, key pmo.type, kind `enum`
--      (Supportive, Controlling, Directive, Strategic; default Controlling). Every feature and every setting stays available in every type.
--      The guarded writer admin_save_system_values gains the `enum` kind (membership in the listed values); the catalogue is patched in place
--      from its own live body (the 8860 pattern). The same group carries the two consumed BRM plan settings, read by
--      benefits_realization_rules() from the settings table: pmo.benefit_review_cadence_months (int 1 to 36, default 3 — the cadence a
--      benefit's own review_cadence_months overrides; a post-closure next review falls within one cadence of the closure or the last
--      review) and pmo.benefit_plan_required (bool, default false, off — when on, a benefit leaves entry only with its realization plan
--      and its plan milestones).
--   6. The permission modules benefits_realization and benefit_reviews (catalogue key in code; no grant is seeded), the nav catalogue keys, the
--      upload/download templates TPL-BENEFITS-REALIZATION and TPL-BENEFIT-REVIEWS, and the data reset parts (anchored on the tools_equipment
--      row, the 8260 pattern). The relations map (0859) and the site relations picture pick the registers and the links up with no change.
--   7. The portfolio link is a text code (benefits_realization.portfolio_code): the portfolio structure does not exist on main yet, so the
--      benefit carries the portfolio code and resolves it when the portfolio lands. Nothing is rebuilt here.
SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Dropdown lists (Settings > Dropdown lists)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('BenefitCategory',      'Benefit category',       'فئة المنفعة',        false, 'pending', false, 'What a benefit is about (PMO-11).'),
  ('BenefitStatus',        'Benefit status',         'حالة المنفعة',        false, 'pending', false, 'Where a benefit is between identification and realization (PMO-11).'),
  ('BenefitReviewOutcome', 'Benefit review outcome', 'نتيجة مراجعة المنفعة', false, 'pending', false, 'What a benefit realization review concluded (PMO-11).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('BenefitCategory', 'Financial',     'Financial',     'مالية',       10),
  ('BenefitCategory', 'Operational',   'Operational',   'تشغيلية',     20),
  ('BenefitCategory', 'Strategic',     'Strategic',     'استراتيجية',  30),
  ('BenefitCategory', 'Compliance',    'Compliance',    'التزام',      40),
  ('BenefitCategory', 'Customer',      'Customer',      'العملاء',     50),
  ('BenefitCategory', 'Environmental', 'Environmental', 'بيئية',       60),
  ('BenefitStatus', 'Identified',  'Identified',  'محددة',           10),
  ('BenefitStatus', 'Planned',     'Planned',     'مخططة',           20),
  ('BenefitStatus', 'Realizing',   'Realizing',   'قيد التحقيق',      30),
  ('BenefitStatus', 'Realized',    'Realized',    'محققة',           40),
  ('BenefitStatus', 'AtRisk',      'At Risk',     'معرضة للخطر',     50),
  ('BenefitStatus', 'NotRealized', 'Not Realized','لم تتحقق',        60),
  ('BenefitStatus', 'Superseded',  'Superseded',  'مستبدلة',         70),
  ('BenefitReviewOutcome', 'OnTrack',     'On Track',     'على المسار',      10),
  ('BenefitReviewOutcome', 'AtRisk',      'At Risk',      'معرضة للخطر',    20),
  ('BenefitReviewOutcome', 'Realized',    'Realized',     'محققة',           30),
  ('BenefitReviewOutcome', 'NotRealized', 'Not Realized', 'لم تتحقق',        40),
  ('BenefitReviewOutcome', 'Deferred',    'Deferred',     'مؤجلة',           50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The registers and their fields (the Matrix rows are the register definitions themselves; no cells are seeded)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('benefits_realization', 'Benefits Realization',        'تحقيق المنافع',            'benefits_realization', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 222),
  ('benefit_reviews',      'Benefit Realization Reviews', 'مراجعات تحقيق المنافع',    'benefit_reviews',      'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 223)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('benefits_realization', 'benefit_code',           'Benefit Code',            'رمز المنفعة',             'text',      true,  false, false, NULL, true,  'Benefit',            10,  NULL),
  ('benefits_realization', 'title',                  'Title',                   'العنوان',                 'text',      true,  false, false, NULL, true,  'Benefit',            20,  NULL),
  ('benefits_realization', 'description',            'Description',             'الوصف',                  'text',      false, false, false, NULL, false, 'Benefit',            30,  NULL),
  ('benefits_realization', 'category',               'Category',                'الفئة',                  'list_code', true,  false, false, NULL, true,  'Benefit',            40,  'BenefitCategory'),
  ('benefits_realization', 'business_owner',         'Business Owner',          'مالك المنفعة',            'user',      true,  false, false, NULL, true,  'Benefit',            50,  NULL),
  ('benefits_realization', 'baseline_value',         'Baseline Value',          'القيمة الأساسية',         'number',    false, false, false, NULL, false, 'Baseline & Target',  60,  NULL),
  ('benefits_realization', 'baseline_unit',          'Unit',                    'وحدة القياس',             'text',      false, false, false, NULL, false, 'Baseline & Target',  70,  NULL),
  ('benefits_realization', 'baseline_date',          'Baseline Date',           'تاريخ الأساس',            'date',      false, false, false, NULL, true,  'Baseline & Target',  80,  NULL),
  ('benefits_realization', 'target_value',           'Target Value',            'القيمة المستهدفة',        'number',    true,  false, false, NULL, true,  'Baseline & Target',  90,  NULL),
  ('benefits_realization', 'target_date',            'Target Date',             'تاريخ الهدف',             'date',      true,  false, false, NULL, true,  'Baseline & Target',  100, NULL),
  ('benefits_realization', 'realization_plan',       'Realization Plan',        'خطة التحقيق',             'text',      false, false, false, NULL, false, 'Realization',        110, NULL),
  ('benefits_realization', 'plan_milestones',        'Plan Milestones',         'معالم خطة التحقيق',       'text',      false, false, false, NULL, false, 'Realization',        115, NULL),
  ('benefits_realization', 'review_cadence_months',  'Review Cadence (Months)', 'دورية المراجعة (أشهر)',   'number',    false, false, false, NULL, true,  'Realization',        118, NULL),
  ('benefits_realization', 'status',                 'Status',                  'الحالة',                  'list_code', true,  false, false, NULL, true,  'Realization',        120, 'BenefitStatus'),
  ('benefits_realization', 'realized_value',         'Realized Value',          'القيمة المحققة',          'number',    false, true,  false, NULL, true,  'Realization',        130, NULL),
  ('benefits_realization', 'portfolio_code',         'Portfolio',               'المحفظة',                 'text',      false, false, false, NULL, true,  'Realization',        140, NULL),
  ('benefits_realization', 'depends_on_benefit_id',  'Depends On Benefit',      'يعتمد على منفعة',         'text',      false, false, false, NULL, true,  'Dependency',         150, NULL),
  ('benefits_realization', 'deliverable_id',         'Deliverable',             'المخرج',                  'text',      false, false, false, NULL, true,  'Dependency',         160, NULL),
  ('benefits_realization', 'closure_date',           'Project Closure Date',    'تاريخ إغلاق المشروع',     'date',      false, false, false, NULL, true,  'Closure & Follow-up',170, NULL),
  ('benefits_realization', 'post_closure_followup',  'Post-Closure Follow-Up',  'متابعة ما بعد الإغلاق',   'yes_no',    false, false, false, NULL, true,  'Closure & Follow-up',180, NULL),
  ('benefits_realization', 'last_review_date',       'Last Review Date',        'تاريخ آخر مراجعة',        'date',      false, false, false, NULL, true,  'Closure & Follow-up',190, NULL),
  ('benefits_realization', 'next_review_date',       'Next Review Date',        'تاريخ المراجعة التالية',  'date',      false, false, false, NULL, true,  'Closure & Follow-up',200, NULL),
  ('benefits_realization', 'remark',                 'Remark',                  'ملاحظات',                 'text',      false, false, false, NULL, false, 'Remark',             210, NULL),
  ('benefit_reviews', 'benefit_id',        'Benefit',          'المنفعة',               'text',      true,  false, false, NULL, true,  'Review',      10, NULL),
  ('benefit_reviews', 'review_date',       'Review Date',      'تاريخ المراجعة',         'date',      true,  false, false, NULL, true,  'Review',      20, NULL),
  ('benefit_reviews', 'reviewer',          'Reviewer',         'المراجع',               'user',      false, false, false, NULL, true,  'Review',      30, NULL),
  ('benefit_reviews', 'review_outcome',    'Review Outcome',   'نتيجة المراجعة',        'list_code', true,  false, false, NULL, true,  'Review',      40, 'BenefitReviewOutcome'),
  ('benefit_reviews', 'realized_value',    'Realized Value',   'القيمة المحققة',         'number',    true,  true,  false, NULL, true,  'Realization', 50, NULL),
  ('benefit_reviews', 'variance_note',     'Variance Note',    'ملاحظة الانحراف',        'text',      false, false, false, NULL, false, 'Realization', 60, NULL),
  ('benefit_reviews', 'next_review_date',  'Next Review Date', 'تاريخ المراجعة التالية', 'date',      false, false, false, NULL, true,  'Realization', 70, NULL),
  ('benefit_reviews', 'remark',            'Remark',           'ملاحظات',               'text',      false, false, false, NULL, false, 'Remark',      80, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('benefits_realization', 'Benefit',             'المنفعة',            10),
    ('benefits_realization', 'Baseline & Target',   'الأساس والهدف',      20),
    ('benefits_realization', 'Realization',         'التحقيق',            30),
    ('benefits_realization', 'Dependency',          'الاعتماد',           40),
    ('benefits_realization', 'Closure & Follow-up', 'الإغلاق والمتابعة', 50),
    ('benefits_realization', 'Remark',              'ملاحظة',             60),
    ('benefit_reviews', 'Review',      'المراجعة', 10),
    ('benefit_reviews', 'Realization', 'التحقيق',  20),
    ('benefit_reviews', 'Remark',      'ملاحظة',   30)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The row triggers (the 0326 deliverables pattern): entry only, unchanged values are never re-checked
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION benefits_realization_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
  leaving boolean := TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state NOT IN ('entry', 'voided');
  v text; cadence int; base_date text; plan_required boolean;
BEGIN
  IF NOT live THEN RETURN NEW; END IF;
  -- date order: the target follows the baseline, the next review follows the last one
  IF coalesce(d ->> 'baseline_date', '') <> '' AND coalesce(d ->> 'target_date', '') <> '' AND d ->> 'target_date' < d ->> 'baseline_date' THEN
    errs := errs || public.reg_err_item('/data/target_date', 'date_error', 'The target date is before the baseline date.');
  END IF;
  IF coalesce(d ->> 'last_review_date', '') <> '' AND coalesce(d ->> 'next_review_date', '') <> '' AND d ->> 'next_review_date' < d ->> 'last_review_date' THEN
    errs := errs || public.reg_err_item('/data/next_review_date', 'date_error', 'The next review date is before the last review date.');
  END IF;
  -- the benefit code is unique per site among current, non-voided benefits (the template match key site + benefit code)
  IF coalesce(btrim(d ->> 'benefit_code'), '') <> '' AND EXISTS (
       SELECT 1 FROM public.register_records x
        WHERE x.register_key = 'benefits_realization' AND x.is_current AND x.state <> 'voided'
          AND x.entity_id <> NEW.entity_id AND x.site_id IS NOT DISTINCT FROM NEW.site_id
          AND lower(btrim(x.data ->> 'benefit_code')) = lower(btrim(d ->> 'benefit_code'))) THEN
    errs := errs || public.reg_err_item('/data/benefit_code', 'duplicate', 'Another current benefit of this site already carries this benefit code.');
  END IF;
  -- closure coherence: the closure follows the baseline; with post-closure follow-up on, the follow-up reviews follow the closure.
  -- The target date has no order against the closure: a benefit is commonly realized after the project closes.
  IF coalesce(d ->> 'baseline_date', '') <> '' AND coalesce(d ->> 'closure_date', '') <> '' AND d ->> 'closure_date' < d ->> 'baseline_date' THEN
    errs := errs || public.reg_err_item('/data/closure_date', 'date_error', 'The project closure date is before the baseline date.');
  END IF;
  IF (d ->> 'post_closure_followup') = 'true' AND coalesce(d ->> 'closure_date', '') <> '' THEN
    IF coalesce(d ->> 'last_review_date', '') <> '' AND d ->> 'last_review_date' < d ->> 'closure_date' THEN
      errs := errs || public.reg_err_item('/data/last_review_date', 'date_error', 'The last review date is before the project closure date.');
    END IF;
    IF coalesce(d ->> 'next_review_date', '') <> '' AND d ->> 'next_review_date' < d ->> 'closure_date' THEN
      errs := errs || public.reg_err_item('/data/next_review_date', 'date_error', 'The next review date is before the project closure date.');
    END IF;
  END IF;
  -- the review cadence: the benefit's own value (a whole number of months, 1 to 36) overrides the pmo.benefit_review_cadence_months
  -- setting (default 3); a post-closure next review falls within one cadence of the last review, or of the closure before any review
  IF coalesce(d ->> 'review_cadence_months', '') <> '' AND ((d ->> 'review_cadence_months') !~ '^[0-9]+$' OR (d ->> 'review_cadence_months')::numeric NOT BETWEEN 1 AND 36) THEN
    errs := errs || public.reg_err_item('/data/review_cadence_months', 'out_of_range', 'A whole number of months from 1 to 36.');
  END IF;
  cadence := CASE WHEN (d ->> 'review_cadence_months') ~ '^[0-9]+$' AND (d ->> 'review_cadence_months')::numeric BETWEEN 1 AND 36
                  THEN (d ->> 'review_cadence_months')::int
                  ELSE least(36, greatest(1, coalesce((SELECT (x.value #>> '{}')::int FROM public.settings x
                                                        WHERE x.key = 'pmo.benefit_review_cadence_months'
                                                          AND (x.value #>> '{}') ~ '^[0-9]{1,9}$'), 3))) END;
  base_date := coalesce(nullif(d ->> 'last_review_date', ''), nullif(d ->> 'closure_date', ''));
  IF (d ->> 'post_closure_followup') = 'true' AND base_date IS NOT NULL AND coalesce(d ->> 'next_review_date', '') <> '' THEN
    BEGIN
      IF (d ->> 'next_review_date')::date > base_date::date + make_interval(months => cadence) THEN
        errs := errs || public.reg_err_item('/data/next_review_date', 'date_error', 'The next review date is more than one review cadence after the closure or the last review.');
      END IF;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      NULL; -- a malformed date is the field-type check of the framework, not this trigger
    END;
  END IF;
  -- values are never negative (a non-number is the field-type check of the framework, not this trigger)
  IF (d ->> 'baseline_value') ~ '^-' THEN errs := errs || public.reg_err_item('/data/baseline_value', 'out_of_range', 'The baseline value is negative.'); END IF;
  IF (d ->> 'target_value') ~ '^-' THEN errs := errs || public.reg_err_item('/data/target_value', 'out_of_range', 'The target value is negative.'); END IF;
  IF (d ->> 'realized_value') ~ '^-' THEN errs := errs || public.reg_err_item('/data/realized_value', 'out_of_range', 'The realized value is negative.'); END IF;
  -- the portfolio code is a short code, resolved when the portfolio lands
  v := d ->> 'portfolio_code';
  IF coalesce(v, '') = '' THEN NEW.data := NEW.data - 'portfolio_code';
  ELSIF v !~ '^[A-Za-z0-9_-]{1,32}$' THEN
    errs := errs || public.reg_err_item('/data/portfolio_code', 'invalid', 'A portfolio code of 1 to 32 letters, digits, - or _.');
  END IF;
  -- the dependency map: a benefit it depends on must be a current benefit, never itself
  v := d ->> 'depends_on_benefit_id';
  IF coalesce(v, '') = '' THEN NEW.data := NEW.data - 'depends_on_benefit_id';
  ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'depends_on_benefit_id' IS NOT DISTINCT FROM v) THEN
    IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || public.reg_err_item('/data/depends_on_benefit_id', 'invalid', 'A record id of benefits_realization.');
    ELSIF v = NEW.entity_id::text THEN
      errs := errs || public.reg_err_item('/data/depends_on_benefit_id', 'link_self', 'A benefit cannot depend on itself.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'benefits_realization' AND x.entity_id::text = v AND x.is_current AND x.state <> 'voided') THEN
      errs := errs || public.reg_err_item('/data/depends_on_benefit_id', 'link_not_found', 'Not a current benefit record.');
    ELSIF EXISTS (
      WITH RECURSIVE chain AS (
        SELECT x.entity_id, x.data ->> 'depends_on_benefit_id' AS dep, ARRAY[x.entity_id] AS path
          FROM public.register_records x
         WHERE x.register_key = 'benefits_realization' AND x.entity_id::text = v AND x.is_current AND x.state <> 'voided'
        UNION ALL
        SELECT y.entity_id, y.data ->> 'depends_on_benefit_id', c.path || y.entity_id
          FROM chain c
          JOIN public.register_records y
            ON y.register_key = 'benefits_realization' AND y.entity_id::text = c.dep AND y.is_current AND y.state <> 'voided'
         WHERE NOT y.entity_id = ANY (c.path)
      )
      SELECT 1 FROM chain WHERE dep = NEW.entity_id::text) THEN
      errs := errs || public.reg_err_item('/data/depends_on_benefit_id', 'link_cycle', 'This dependency would close a cycle: the benefit it depends on already depends, directly or through other benefits, on this benefit.');
    END IF;
  END IF;
  -- the deliverable it feeds must be a current deliverable of the same site
  v := d ->> 'deliverable_id';
  IF coalesce(v, '') = '' THEN NEW.data := NEW.data - 'deliverable_id';
  ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'deliverable_id' IS NOT DISTINCT FROM v) THEN
    IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || public.reg_err_item('/data/deliverable_id', 'invalid', 'A record id of deliverables.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'deliverables' AND x.entity_id::text = v AND x.is_current AND x.state <> 'voided') THEN
      errs := errs || public.reg_err_item('/data/deliverable_id', 'link_not_found', 'Not a current deliverable.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'deliverables' AND x.entity_id::text = v AND x.is_current AND x.state <> 'voided' AND x.site_id IS NOT DISTINCT FROM NEW.site_id) THEN
      errs := errs || public.reg_err_item('/data/deliverable_id', 'link_other_site', 'The linked deliverable belongs to another site.');
    END IF;
  END IF;
  -- a benefit with post-closure follow-up on needs its closure date and its next review date before it leaves entry (in entry the
  -- follow-up may be planned before the project closes, so neither is demanded of a draft)
  IF leaving AND (d ->> 'post_closure_followup') = 'true' AND coalesce(d ->> 'closure_date', '') = '' THEN
    errs := errs || public.reg_err_item('/data/closure_date', 'required', 'A benefit with post-closure follow-up needs its project closure date.');
  END IF;
  IF leaving AND (d ->> 'post_closure_followup') = 'true' AND coalesce(d ->> 'next_review_date', '') = '' THEN
    errs := errs || public.reg_err_item('/data/next_review_date', 'required', 'A benefit with post-closure follow-up needs its next review date.');
  END IF;
  -- the plan setting (off by default): when pmo.benefit_plan_required is on, the plan and its milestones are required to leave entry
  plan_required := coalesce((SELECT x.value = 'true'::jsonb FROM public.settings x WHERE x.key = 'pmo.benefit_plan_required'), false);
  IF leaving AND plan_required THEN
    IF coalesce(btrim(d ->> 'realization_plan'), '') = '' THEN
      errs := errs || public.reg_err_item('/data/realization_plan', 'required', 'The benefit plan setting is on: a benefit needs its realization plan.');
    END IF;
    IF coalesce(btrim(d ->> 'plan_milestones'), '') = '' THEN
      errs := errs || public.reg_err_item('/data/plan_milestones', 'required', 'The benefit plan setting is on: a benefit needs its plan milestones.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER b_benefits_realization_rules BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'benefits_realization') EXECUTE FUNCTION benefits_realization_rules();

CREATE OR REPLACE FUNCTION benefit_reviews_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
  v text;
BEGIN
  IF NOT live THEN RETURN NEW; END IF;
  IF (d ->> 'realized_value') ~ '^-' THEN errs := errs || public.reg_err_item('/data/realized_value', 'out_of_range', 'The realized value is negative.'); END IF;
  IF coalesce(d ->> 'review_date', '') <> '' AND coalesce(d ->> 'next_review_date', '') <> '' AND d ->> 'next_review_date' < d ->> 'review_date' THEN
    errs := errs || public.reg_err_item('/data/next_review_date', 'date_error', 'The next review date is before the review date.');
  END IF;
  -- one review per benefit per review date among current, non-voided reviews (the template match key site + benefit + review date)
  IF coalesce(d ->> 'benefit_id', '') <> '' AND coalesce(d ->> 'review_date', '') <> '' AND EXISTS (
       SELECT 1 FROM public.register_records x
        WHERE x.register_key = 'benefit_reviews' AND x.is_current AND x.state <> 'voided'
          AND x.entity_id <> NEW.entity_id
          AND x.data ->> 'benefit_id' = d ->> 'benefit_id'
          AND x.data ->> 'review_date' = d ->> 'review_date') THEN
    errs := errs || public.reg_err_item('/data/review_date', 'duplicate', 'A current review of this benefit already exists for this review date.');
  END IF;
  -- a post-closure review does not predate the closure of its benefit, when the benefit carries a closure date
  IF coalesce(d ->> 'benefit_id', '') <> '' AND coalesce(d ->> 'review_date', '') <> '' AND EXISTS (
       SELECT 1 FROM public.register_records x
        WHERE x.register_key = 'benefits_realization' AND x.entity_id::text = d ->> 'benefit_id'
          AND x.is_current AND x.state <> 'voided'
          AND coalesce(x.data ->> 'closure_date', '') <> '' AND d ->> 'review_date' < x.data ->> 'closure_date') THEN
    errs := errs || public.reg_err_item('/data/review_date', 'date_error', 'The review date is before the project closure date of its benefit.');
  END IF;
  -- the reviewed benefit must be a current benefit of the same site
  v := d ->> 'benefit_id';
  IF coalesce(v, '') = '' THEN NEW.data := NEW.data - 'benefit_id';
  ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'benefit_id' IS NOT DISTINCT FROM v) THEN
    IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || public.reg_err_item('/data/benefit_id', 'invalid', 'A record id of benefits_realization.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'benefits_realization' AND x.entity_id::text = v AND x.is_current AND x.state <> 'voided') THEN
      errs := errs || public.reg_err_item('/data/benefit_id', 'link_not_found', 'Not a current benefit.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'benefits_realization' AND x.entity_id::text = v AND x.is_current AND x.state <> 'voided' AND x.site_id IS NOT DISTINCT FROM NEW.site_id) THEN
      errs := errs || public.reg_err_item('/data/benefit_id', 'link_other_site', 'The linked benefit belongs to another site.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER b_benefit_reviews_rules BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'benefit_reviews') EXECUTE FUNCTION benefit_reviews_rules();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The side-menu catalogue keys (labels, icon, route and rights stay in the web code)
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('benefits_realization', 'registers', 42, '9628'),
       ('benefit_reviews', 'registers', 43, '9628')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The upload/download templates
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-BENEFITS-REALIZATION', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","benefit_code"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'benefits_realization'
ON CONFLICT (template_id) DO NOTHING;
INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-BENEFIT-REVIEWS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","benefit_id","review_date"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'benefit_reviews'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The declared links: the dependency map (enforce = false, like the older links; switched on in Settings > Register
--    links after the orphan check). A row is written only when the target register exists.
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('benefits_realization', 'depends_on_benefit_id', 'benefits_realization', NULL::text, false, ARRAY['benefit_code', 'title']::text[], false, 2980),
  ('benefits_realization', 'deliverable_id',        'deliverables',         NULL::text, true,  ARRAY['deliverable_no', 'title']::text[], false, 2981),
  ('benefit_reviews',      'benefit_id',            'benefits_realization', NULL::text, true,  ARRAY['benefit_code', 'title']::text[], false, 2982)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key) AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The follow-up link trigger (0629), seeded DISABLED (enabled = false, off by default like every link trigger): an approved review
-- proposes its next_review_date as the benefit's next_review_date once an admin enables it in Settings > Link triggers. The seed is
-- safe under the 0629 schema: the foreign key points at the register_links row above and the unique key makes the seed idempotent.
INSERT INTO link_triggers (register_key, field_code, source_field, target_field, enabled)
SELECT 'benefit_reviews', 'benefit_id', 'next_review_date', 'next_review_date', false
 WHERE EXISTS (SELECT 1 FROM register_links k WHERE k.register_key = 'benefit_reviews' AND k.field_code = 'benefit_id')
ON CONFLICT (register_key, field_code, target_field) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The PMO type setting: system_values group `pmo`, key pmo.type, kind `enum`. The default (Controlling) is the value in
--    force before, so nothing changes until an admin saves. The writer gains the `enum` kind (membership in the listed
--    values); the catalogue is patched in place from its own live body (the 8860 pattern).
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"group": "pmo"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "pmo", "key": "pmo.type", "kind": "enum", "values": ["Supportive", "Controlling", "Directive", "Strategic"], "default": "Controlling"},
    {"group": "pmo", "key": "pmo.benefit_review_cadence_months", "kind": "int", "min": 1, "max": 36, "default": 3},
    {"group": "pmo", "key": "pmo.benefit_plan_required", "kind": "bool", "default": false}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

DO $$
DECLARE
  def text;
  marker text := $q$      IF jsonb_typeof(x) <> 'boolean' THEN errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'true or false.'); END IF;$q$;
  add text := $q$
    ELSIF c ->> 'kind' = 'enum' THEN
      IF jsonb_typeof(x) <> 'string' OR NOT ((c -> 'values') ? (x #>> '{}')) THEN
        errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'One of the listed values.');
      END IF;$q$;
BEGIN
  def := pg_get_functiondef('public.admin_save_system_values(text,jsonb,text,integer)'::regprocedure);
  IF position('''enum''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'admin_save_system_values has no bool branch to patch'; END IF;
    EXECUTE replace(def, marker, marker || add);
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text;
  add text := E'\n    (''benefits_realization'', ''registers'', ''project'', 298, ''Benefits Realization'', ''تحقيق المنافع'', ''{sites}''::text[]),\n    (''benefit_reviews'',      ''registers'', ''project'', 299, ''Benefit Realization Reviews'', ''مراجعات تحقيق المنافع'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''benefits_realization''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''benefits_realization''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''benefits_realization'', ''benefit_reviews''');
  END IF;
END $$;
