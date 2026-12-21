-- ARCH46 45_circuit_breaker_dead_letter. Additive, safe to repeat. Mirror: byte-identical in db/sql and prisma migrations.
SELECT set_config('app.region_ids','*',true);

-- Circuit breaker per integration link + automatic dead-letter handling, on the SAME
-- integration_deliveries/integration_links (no parallel engine). Thresholds/timeouts
-- are settings; opening the breaker alerts through the central notifications unit;
-- half-open admits one probe; success closes, failure re-opens with backoff.
CREATE TABLE IF NOT EXISTS integration_circuit_state (
  link_id uuid PRIMARY KEY REFERENCES integration_links(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'closed' CHECK (state IN ('closed','open','half_open')),
  consecutive_failures int NOT NULL DEFAULT 0, opened_at timestamptz,
  next_probe_at timestamptz, probe_in_flight boolean NOT NULL DEFAULT false,
  last_error text, updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE integration_circuit_state ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS circuit_admin_read ON integration_circuit_state;
CREATE POLICY circuit_admin_read ON integration_circuit_state FOR SELECT
  USING (coalesce(public.app_actor_is_system_admin(),false));
INSERT INTO settings(key,value,description,updated_at) VALUES
 ('integrations.circuit_breaker','{"enabled":true,"failure_threshold":5,"open_seconds":300,"half_open_probes":1,"dlq_auto_requeue":true,"dlq_max_requeues":3,"alert_on_open":true}'::jsonb,
  'ARCH46-45 circuit breaker + dead-letter thresholds/timeouts; System Admin changes with a reason.',now())
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.integration_circuit_cfg() RETURNS jsonb LANGUAGE sql STABLE AS
$$ SELECT coalesce((SELECT value FROM public.settings WHERE key='integrations.circuit_breaker'),'{}'::jsonb) $$;
CREATE OR REPLACE FUNCTION public.integration_circuit_allow(p_link uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.integration_circuit_state%ROWTYPE; cfg jsonb:=public.integration_circuit_cfg();
BEGIN
  IF NOT coalesce((cfg->>'enabled')::boolean,true) THEN RETURN true; END IF;
  INSERT INTO public.integration_circuit_state(link_id) VALUES(p_link) ON CONFLICT DO NOTHING;
  SELECT * INTO s FROM public.integration_circuit_state WHERE link_id=p_link FOR UPDATE;
  IF s.state='closed' THEN RETURN true; END IF;
  IF s.state='open' AND s.next_probe_at IS NOT NULL AND s.next_probe_at<=now() THEN
    UPDATE public.integration_circuit_state SET state='half_open',probe_in_flight=true,updated_at=now() WHERE link_id=p_link;
    RETURN true; -- the single probe
  END IF;
  RETURN false;
END $$;
CREATE OR REPLACE FUNCTION public.integration_circuit_record(p_link uuid,p_ok boolean,p_error text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE s public.integration_circuit_state%ROWTYPE; cfg jsonb:=public.integration_circuit_cfg();
  threshold int:=greatest(coalesce((cfg->>'failure_threshold')::int,5),1);
  open_secs int:=greatest(coalesce((cfg->>'open_seconds')::int,300),10);
BEGIN
  INSERT INTO public.integration_circuit_state(link_id) VALUES(p_link) ON CONFLICT DO NOTHING;
  SELECT * INTO s FROM public.integration_circuit_state WHERE link_id=p_link FOR UPDATE;
  IF p_ok THEN
    UPDATE public.integration_circuit_state SET state='closed',consecutive_failures=0,opened_at=NULL,
      next_probe_at=NULL,probe_in_flight=false,last_error=NULL,updated_at=now() WHERE link_id=p_link;
    RETURN jsonb_build_object('state','closed','failures',0);
  END IF;
  s.consecutive_failures:=s.consecutive_failures+1;
  IF s.state='half_open' OR s.consecutive_failures>=threshold THEN
    UPDATE public.integration_circuit_state SET state='open',consecutive_failures=s.consecutive_failures,
      opened_at=now(),next_probe_at=now()+make_interval(secs=>open_secs),probe_in_flight=false,
      last_error=left(coalesce(p_error,''),500),updated_at=now() WHERE link_id=p_link;
    IF coalesce((cfg->>'alert_on_open')::boolean,true) THEN
      INSERT INTO public.notifications(user_id,channel,kind,title,body,module_key)
      SELECT u.id,'in_app','integration_circuit_open','Integration circuit opened',
             'Link '||p_link::text||' paused after '||s.consecutive_failures||' failures; dead-letter auto-requeue continues per policy.',
             'admin.integrations'
      FROM public.users u WHERE u.status='active' AND public.app_user_is_system_admin(u.id);
    END IF;
    PERFORM public.log_audit_write('integration_circuit_open','integration_link',p_link::text,NULL,
      jsonb_build_object('failures',s.consecutive_failures,'open_seconds',open_secs),'ARCH46-45 breaker opened');
    RETURN jsonb_build_object('state','open','failures',s.consecutive_failures,'next_probe_in_seconds',open_secs);
  END IF;
  UPDATE public.integration_circuit_state SET consecutive_failures=s.consecutive_failures,
    last_error=left(coalesce(p_error,''),500),updated_at=now() WHERE link_id=p_link;
  RETURN jsonb_build_object('state',s.state,'failures',s.consecutive_failures);
END $$;

-- Grants (the 9574 pattern): definer-owned, never PUBLIC.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_circuit_cfg()','integration_circuit_allow(uuid)',
    'integration_circuit_record(uuid,boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
