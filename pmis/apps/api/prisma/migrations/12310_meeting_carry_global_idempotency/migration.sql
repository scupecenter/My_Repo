--- 0.15.9654: an action is carried once, anywhere (item 29 follow-up; port of #1607's global idempotency onto migration 6021).
---
--- 6021's meeting_carry_actions skips a source row only when the TARGET meeting already holds its tag, so the same open
--- action could be carried into several meetings. The skip now scans every register record's action_items_list: a row
--- whose carried_from tag exists anywhere is skipped. In-place, anchor-checked patch of meeting_carry_actions; no new
--- function, no grant change (the EXECUTE door of 6021 stands), no table change, nothing is on until the setting is on.

DO $$
DECLARE def text; patched text;
  anchor text := E'    IF EXISTS (SELECT 1 FROM jsonb_array_elements(cur_rows) c WHERE c ->> \'carried_from\' = tag) THEN skipped := skipped + 1; CONTINUE; END IF;';
  wide text := E'    IF EXISTS (SELECT 1 FROM public.register_records x, jsonb_array_elements(coalesce(x.data -> \'action_items_list\', \'[]\'::jsonb)) c WHERE x.register_key = \'meetings\' AND c ->> \'carried_from\' = tag) THEN skipped := skipped + 1; CONTINUE; END IF;';
BEGIN
  def := pg_get_functiondef('public.meeting_carry_actions(uuid)'::regprocedure);
  IF position(wide IN def) > 0 THEN RETURN; END IF;
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'meeting_carry_actions: the carry-once anchor was not found'; END IF;
  patched := replace(def, anchor, wide);
  EXECUTE patched;
END $$;
