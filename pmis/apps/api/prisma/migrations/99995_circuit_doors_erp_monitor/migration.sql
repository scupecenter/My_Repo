-- 99995_circuit_doors_erp_monitor: the circuit doors (99994) also run as the
-- signed erp_sync and external_monitor jobs. Mirror:
-- db/sql/99995_circuit_doors_erp_monitor.sql (kept byte-identical).
--
-- 99994 admitted only integration_send / outbound_send / ext_verify (or an
-- integrations admin), so the ERP item-mirror run and the external-monitoring
-- heartbeat could not use the one breaker engine from their worker ticks.
-- This forward fix patches both door guards in place (0887 pattern): the
-- signed job list gains erp_sync and external_monitor, nothing else changes.
-- 99995 sorts after 99994 in lexicographic order, so the patched bodies are
-- final on a fresh install. Additive and safe to repeat: a body already
-- carrying the wider list is left untouched, and a missing door is skipped.

DO $$ DECLARE f text; def text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_circuit_allow(text,jsonb)',
                           'integration_circuit_record(text,jsonb,boolean,text)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    def := pg_get_functiondef(('public.' || f)::regprocedure);
    IF position('''erp_sync''' IN def) = 0 THEN
      def := replace(def,
        'NOT IN (''integration_send'', ''outbound_send'', ''ext_verify'')',
        'NOT IN (''integration_send'', ''outbound_send'', ''ext_verify'', ''erp_sync'', ''external_monitor'')');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;
