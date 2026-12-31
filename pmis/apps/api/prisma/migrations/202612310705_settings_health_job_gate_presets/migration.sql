-- 202612310705 (SET-21, PMO-17): nightly settings-health job registration where the
-- job registry table exists, plus gate preset catalogue for the editor.
CREATE TABLE IF NOT EXISTS public.pmo_gate_presets (
  code text PRIMARY KEY, name_en text NOT NULL, name_ar text NOT NULL,
  gates jsonb NOT NULL);
ALTER TABLE public.pmo_gate_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_gate_presets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.pmo_gate_presets;
CREATE POLICY rls_seed_write ON public.pmo_gate_presets FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
INSERT INTO public.pmo_gate_presets (code,name_en,name_ar,gates) VALUES
 ('pmi5','PMI 5 gates','بوابات PMI الخمس','[{"gate_key":"initiate","name_en":"Initiate","name_ar":"البدء"},{"gate_key":"plan","name_en":"Plan","name_ar":"التخطيط"},{"gate_key":"execute","name_en":"Execute","name_ar":"التنفيذ"},{"gate_key":"monitor","name_en":"Monitor","name_ar":"المراقبة"},{"gate_key":"close","name_en":"Close","name_ar":"الإغلاق"}]'::jsonb),
 ('prince2','PRINCE2 stages','مراحل PRINCE2','[{"gate_key":"starting_up","name_en":"Starting up","name_ar":"التهيئة"},{"gate_key":"initiating","name_en":"Initiating","name_ar":"البدء"},{"gate_key":"delivery","name_en":"Delivery","name_ar":"التسليم"},{"gate_key":"closing","name_en":"Closing","name_ar":"الإغلاق"}]'::jsonb),
 ('telecom_rollout','Telecom rollout gates','بوابات نشر الاتصالات','[{"gate_key":"site_acquisition","name_en":"Site acquisition","name_ar":"استحواذ الموقع"},{"gate_key":"rfc","name_en":"RFC","name_ar":"جاهز للتشغيل التجريبي"},{"gate_key":"rfi","name_en":"RFI","name_ar":"جاهز للتكامل"},{"gate_key":"on_air","name_en":"On-Air","name_ar":"في الخدمة"},{"gate_key":"pac","name_en":"PAC","name_ar":"القبول المؤقت"},{"gate_key":"fac","name_en":"FAC","name_ar":"القبول النهائي"}]'::jsonb)
ON CONFLICT (code) DO NOTHING;
DO $$
BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    BEGIN
      EXECUTE 'INSERT INTO public.job_registry (code, name_en, name_ar, schedule, is_enabled)
               VALUES (''settings_health_nightly'',''Settings health'',''صحة الإعدادات'',''0 3 * * *'',true)
               ON CONFLICT (code) DO NOTHING';
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
END $$;
