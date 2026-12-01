-- 1630 (data intake DI-4, contract 0.15.1630): learned mappings. A name accepted in the review queue (1629) is kept as an entity alias marked source 'learned', so the
-- next file that writes the same name is known at once (data_match scores an active alias 98; intake_stage does not queue it again). A person who saves the same name
-- on the aliases screen turns it back to 'manual' (imp_entity_alias_save, 0930). Switching a learned alias off stays a normal alias change with a reason and an audit
-- row, and the name is then queued again next time. Nothing is guessed: a learned alias exists only because a reviewer accepted that name for that record, and it never
-- grants anything. intake_decide (1629) is patched in place, once, and raises when its anchor is gone.

DO $$
DECLARE def text; anchor text := 'UPDATE public.intake_staged SET status = ''accepted'''; hits int;
BEGIN
  def := pg_get_functiondef('public.intake_decide(text,uuid[],text,text,text)'::regprocedure);
  IF position('''learned''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'intake_decide: expected one accept update to patch, found %', hits; END IF;
    def := replace(def, anchor, 'UPDATE public.entity_aliases SET source = ''learned'' WHERE kind = r.kind AND alias = r.value_norm;' || chr(10) || '    ' || anchor);
    EXECUTE def;
  END IF;
END $$;
