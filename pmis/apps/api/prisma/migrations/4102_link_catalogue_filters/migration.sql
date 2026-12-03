-- 4102_link_catalogue_filters: Settings > Register links edits the picker labels and filters of a link (audit: backend param with no Settings UI).
-- Mirror: db/sql/4102_link_catalogue_filters.sql (kept byte-identical to prisma/migrations/4102_link_catalogue_filters/migration.sql).
--
-- register_links.label_fields, data_in and data_not_like (0410) are read by the picker (register_link_options/rules) and by the check on save,
-- but were seeded only: the catalogue never returned them and the save door never accepted them. Now, additive:
--   * register_link_catalogue() also returns label_fields, data_in, data_not_like of every link.
--   * admin_register_link_catalogue_save(links, reason, version) accepts them, optional, per link: a missing key keeps the value, a JSON null clears it.
--     label_fields: up to 8 of a field code, a|b, field>key or @party (the 0410 syntax). data_in / data_not_like: up to 20 active fields of the
--     target register, each 1 to 50 values of up to 200 chars. The whole list is validated before anything changes, as before.
-- Patched in place (pg_get_functiondef and replace, anchors asserted, idempotent). No table, column, grant, role or permission change; same doors and audit.

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.register_link_catalogue()'::regprocedure);
  IF position('label_fields' IN def) = 0 THEN
    IF position($rlf$'enabled', k.is_active)$rlf$ IN def) = 0 THEN RAISE EXCEPTION 'register_link_catalogue: link object marker not found'; END IF;
    EXECUTE replace(def, $rlf$'enabled', k.is_active)$rlf$, $rlf$'enabled', k.is_active, 'label_fields', k.label_fields, 'data_in', k.data_in, 'data_not_like', k.data_not_like)$rlf$);
  END IF;

  def := pg_get_functiondef('public.admin_register_link_catalogue_save(jsonb,text,integer)'::regprocedure);
  IF position('label_fields' IN def) = 0 THEN
    IF position($rlf$  END LOOP;
  -- nothing is deleted$rlf$ IN def) = 0 THEN RAISE EXCEPTION 'admin_register_link_catalogue_save: marker not found'; END IF;
    def := replace(def, $rlf$  END LOOP;
  -- nothing is deleted$rlf$, $rlf$
    IF e ? 'label_fields' AND coalesce(jsonb_typeof(e -> 'label_fields'), 'null') <> 'null' THEN
      IF jsonb_typeof(e -> 'label_fields') <> 'array' OR jsonb_array_length(e -> 'label_fields') > 8
         OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(e -> 'label_fields') lf WHERE lf !~ '^(@party|[a-z][a-z0-9_]{0,63}([>|][a-z][a-z0-9_]{0,63})*)$') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/label_fields', 'invalid', 'Up to 8 labels: a field code, a|b, field>key or @party.')));
      END IF;
    END IF;
    FOREACH k IN ARRAY ARRAY['data_in', 'data_not_like'] LOOP
      IF e ? k AND coalesce(jsonb_typeof(e -> k), 'null') <> 'null' THEN
        IF jsonb_typeof(e -> k) <> 'object'
           OR (SELECT count(*) FROM jsonb_object_keys(e -> k)) > 20
           OR EXISTS (SELECT 1 FROM jsonb_each(e -> k) d
               WHERE d.key !~ '^[a-z][a-z0-9_]{0,63}$'
                  OR jsonb_typeof(d.value) <> 'array'
                  OR jsonb_array_length(d.value) < 1 OR jsonb_array_length(d.value) > 50
                  OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(d.value) v WHERE length(v) > 200)
                  OR NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = e ->> 'to_register' AND f.code = d.key AND f.is_active)) THEN
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/links/' || i || '/' || k, 'invalid', 'Up to 20 active fields of the target register, each 1 to 50 values of up to 200 chars.')));
        END IF;
      END IF;
    END LOOP;
  END LOOP;
  -- nothing is deleted$rlf$);
    IF position($rlf$same_site = coalesce((e ->> 'same_site')::boolean, o.same_site), rev = o.rev + 1$rlf$ IN def) = 0 THEN RAISE EXCEPTION 'admin_register_link_catalogue_save: marker not found'; END IF;
    def := replace(def, $rlf$same_site = coalesce((e ->> 'same_site')::boolean, o.same_site), rev = o.rev + 1$rlf$, $rlf$same_site = coalesce((e ->> 'same_site')::boolean, o.same_site),
             label_fields = CASE WHEN e ? 'label_fields' THEN (CASE WHEN jsonb_typeof(e -> 'label_fields') = 'null' THEN NULL ELSE (SELECT coalesce(array_agg(x), '{}'::text[]) FROM jsonb_array_elements_text(e -> 'label_fields') x) END) ELSE o.label_fields END,
             data_in = CASE WHEN e ? 'data_in' THEN (CASE WHEN jsonb_typeof(e -> 'data_in') = 'null' THEN NULL ELSE e -> 'data_in' END) ELSE o.data_in END,
             data_not_like = CASE WHEN e ? 'data_not_like' THEN (CASE WHEN jsonb_typeof(e -> 'data_not_like') = 'null' THEN NULL ELSE e -> 'data_not_like' END) ELSE o.data_not_like END, rev = o.rev + 1$rlf$);
    IF position($rlf$AND (is_active, enforce, same_site) IS DISTINCT FROM (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce), coalesce((e ->> 'same_site')::boolean, o.same_site))$rlf$ IN def) = 0 THEN RAISE EXCEPTION 'admin_register_link_catalogue_save: marker not found'; END IF;
    def := replace(def, $rlf$AND (is_active, enforce, same_site) IS DISTINCT FROM (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce), coalesce((e ->> 'same_site')::boolean, o.same_site))$rlf$, $rlf$AND (is_active, enforce, same_site, label_fields, data_in, data_not_like) IS DISTINCT FROM (coalesce((e ->> 'enabled')::boolean, o.is_active), coalesce((e ->> 'enforce')::boolean, o.enforce), coalesce((e ->> 'same_site')::boolean, o.same_site), CASE WHEN e ? 'label_fields' THEN (CASE WHEN jsonb_typeof(e -> 'label_fields') = 'null' THEN NULL ELSE (SELECT coalesce(array_agg(x), '{}'::text[]) FROM jsonb_array_elements_text(e -> 'label_fields') x) END) ELSE o.label_fields END, CASE WHEN e ? 'data_in' THEN (CASE WHEN jsonb_typeof(e -> 'data_in') = 'null' THEN NULL ELSE e -> 'data_in' END) ELSE o.data_in END, CASE WHEN e ? 'data_not_like' THEN (CASE WHEN jsonb_typeof(e -> 'data_not_like') = 'null' THEN NULL ELSE e -> 'data_not_like' END) ELSE o.data_not_like END)$rlf$);
    IF position($rlf$INSERT INTO public.register_links (register_key, field_code, target_register, enforce, same_site, is_active, sort_order)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false),
              coalesce((e ->> 'enabled')::boolean, true), nxt);$rlf$ IN def) = 0 THEN RAISE EXCEPTION 'admin_register_link_catalogue_save: marker not found'; END IF;
    def := replace(def, $rlf$INSERT INTO public.register_links (register_key, field_code, target_register, enforce, same_site, is_active, sort_order)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false),
              coalesce((e ->> 'enabled')::boolean, true), nxt);$rlf$, $rlf$INSERT INTO public.register_links (register_key, field_code, target_register, enforce, same_site, is_active, sort_order, label_fields, data_in, data_not_like)
      VALUES (e ->> 'from_register', e ->> 'field', e ->> 'to_register', coalesce((e ->> 'enforce')::boolean, false), coalesce((e ->> 'same_site')::boolean, false),
              coalesce((e ->> 'enabled')::boolean, true), nxt, CASE WHEN e ? 'label_fields' AND coalesce(jsonb_typeof(e -> 'label_fields'), 'null') <> 'null' THEN (SELECT coalesce(array_agg(x), '{}'::text[]) FROM jsonb_array_elements_text(e -> 'label_fields') x) END, CASE WHEN e ? 'data_in' AND coalesce(jsonb_typeof(e -> 'data_in'), 'null') <> 'null' THEN e -> 'data_in' END, CASE WHEN e ? 'data_not_like' AND coalesce(jsonb_typeof(e -> 'data_not_like'), 'null') <> 'null' THEN e -> 'data_not_like' END);$rlf$);
    EXECUTE def;
  END IF;
END $$;
