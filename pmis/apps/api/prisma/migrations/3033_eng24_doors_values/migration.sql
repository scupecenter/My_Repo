-- ENG-24 W4 (1/2): door functions with an inline VALUES insert route it through the unified engine.
-- Only the INSERT statement is swapped for notify_emit/notify_one (dedupe 'none', the old behaviour);
-- everything else in each body is byte-identical (pg_get_functiondef patch, repo rule 3; fails loudly on a wrong anchor).

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (r.user_id, 'in_app', 'system',
    left(CASE WHEN p_status = 'granted' THEN public.access_request_text('granted', 'Access granted') ELSE public.access_request_text('declined', 'Access request declined') END, 200),
    left(r.area || E'\n' || why, 2000), r.area);$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[r.user_id], 'system', left(CASE WHEN p_status = 'granted' THEN public.access_request_text('granted', 'Access granted') ELSE public.access_request_text('declined', 'Access request declined') END, 200), left(r.area || E'\n' || why, 2000), r.area, NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'access_request_decide' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function access_request_decide not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[r.user_id], 'system', left(CASE WHEN $E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in access_request_decide';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in access_request_decide';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (adm, 'in_app', 'assignment_request', 'New-device code not sent',
        left(who || ' signed in from a new browser, but the sign-in code could not be mailed. The sign-in was allowed. Check the mail server.', 2000), '/admin/users/' || p_user::text);$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[adm], 'assignment_request', 'New-device code not sent', left(who || ' signed in from a new browser, but the sign-in code could not be mailed. The sign-in was allowed. Check the mail server.', 2000), '/admin/users/' || p_user::text, NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'auth_device_mail_alert' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function auth_device_mail_alert not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[adm], 'assignment_request', 'New-devi$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in auth_device_mail_alert';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in auth_device_mail_alert';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
        VALUES (u, 'in_app', 'holiday_tentative', 'Confirm a tentative holiday',
                coalesce(h.name, 'A holiday') || ' on ' || h.date::text || ' is still tentative (' || (h.date - today)::text || ' days ahead). Confirm the date on the official announcement.', lnk);$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[u], 'holiday_tentative', 'Confirm a tentative holiday', coalesce(h.name, 'A holiday') || ' on ' || h.date::text || ' is still tentative (' || (h.date - today)::text || ' days ahead). Confirm the date on the official announcement.', lnk, NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'cal_tentative_reminders' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function cal_tentative_reminders not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[u], 'holiday_tentative', 'Confirm a t$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in cal_tentative_reminders';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in cal_tentative_reminders';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (u, 'in_app', 'company_document', CASE stage WHEN 'expired' THEN 'A company document has expired' ELSE 'A company document expires soon' END,
              t.pname || ': ' || t.tl || ' ' || CASE stage WHEN 'expired' THEN 'expired on ' ELSE 'expires on ' END || t.exp::text || '. Information only: orders and assignments are not blocked.',
              '/companies/' || t.pid::text);$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[u], 'company_document', CASE stage WHEN 'expired' THEN 'A company document has expired' ELSE 'A company document expires soon' END, t.pname || ': ' || t.tl || ' ' || CASE stage WHEN 'expired' THEN 'expired on ' ELSE 'expires on ' END || t.exp::text || '. Information only: orders and assignments are not blocked.', '/companies/' || t.pid::text, NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'company_documents_daily_alerts' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function company_documents_daily_alerts not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[u], 'company_document', CASE stage WH$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in company_documents_daily_alerts';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in company_documents_daily_alerts';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
        VALUES (holder.user_id, 'in_app', 'daily_plan_reminder', 'Tomorrow Plan is empty',
                'The plan of ' || g.name_en || ' for ' || to_char(nxt, 'YYYY-MM-DD') || ' has no site yet. Add the sites of the next working day.',
                '/my-work/daily-plan?tab=tomorrow&date=' || to_char(today, 'YYYY-MM-DD'), g.region_id, 'daily_plan');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[holder.user_id], 'daily_plan_reminder', 'Tomorrow Plan is empty', 'The plan of ' || g.name_en || ' for ' || to_char(nxt, 'YYYY-MM-DD') || ' has no site yet. Add the sites of the next working day.', '/my-work/daily-plan?tab=tomorrow&date=' || to_char(today, 'YYYY-MM-DD'), NULL, g.region_id, 'daily_plan');$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'dp_tick' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function dp_tick not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[holder.user_id], 'daily_plan_reminder$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in dp_tick';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in dp_tick';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (r.user_id, 'in_app', 'email_change_decided',
          CASE WHEN p_approve THEN 'Your email change was approved' ELSE 'Your email change was rejected' END,
          CASE WHEN p_approve THEN 'Your sign-in email is now ' || r.new_email || '. ' ELSE 'Your email stays ' || r.old_email || '. ' END
            || 'Reason: ' || btrim(p_reason),
          '/profile');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[r.user_id], 'email_change_decided', CASE WHEN p_approve THEN 'Your email change was approved' ELSE 'Your email change was rejected' END, CASE WHEN p_approve THEN 'Your sign-in email is now ' || r.new_email || '. ' ELSE 'Your email stays ' || r.old_email || '. ' END
            || 'Reason: ' || btrim(p_reason), '/profile', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'idm_decide_email_change' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function idm_decide_email_change not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[r.user_id], 'email_change_decided', C$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in idm_decide_email_change';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in idm_decide_email_change';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (r.user_id, 'in_app', 'phone_change_decided',
          CASE WHEN p_approve THEN 'Your phone change was approved' ELSE 'Your phone change was rejected' END,
          CASE WHEN p_approve THEN coalesce('Your sign-in phone is now ' || r.new_phone || '. ', 'Your phone was removed. ')
               ELSE coalesce('Your phone stays ' || r.old_phone || '. ', 'Your account still has no phone. ') END
            || 'Reason: ' || btrim(p_reason),
          '/profile');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[r.user_id], 'phone_change_decided', CASE WHEN p_approve THEN 'Your phone change was approved' ELSE 'Your phone change was rejected' END, CASE WHEN p_approve THEN coalesce('Your sign-in phone is now ' || r.new_phone || '. ', 'Your phone was removed. ')
               ELSE coalesce('Your phone stays ' || r.old_phone || '. ', 'Your account still has no phone. ') END
            || 'Reason: ' || btrim(p_reason), '/profile', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'idm_decide_phone_change' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function idm_decide_phone_change not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[r.user_id], 'phone_change_decided', C$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in idm_decide_phone_change';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in idm_decide_phone_change';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (d, 'in_app', 'email_change_requested', 'Email change to approve',
            u.display_name || coalesce(' (' || btrim(u.employee_id) || ')', '') || ' asks to change their email to ' || e || '.',
            '/admin/users?email_changes=pending');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[d], 'email_change_requested', 'Email change to approve', u.display_name || coalesce(' (' || btrim(u.employee_id) || ')', '') || ' asks to change their email to ' || e || '.', '/admin/users?email_changes=pending', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'idm_request_email_change' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function idm_request_email_change not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[d], 'email_change_requested', 'Email $E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in idm_request_email_change';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in idm_request_email_change';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (d, 'in_app', 'phone_change_requested', 'Phone change to approve',
            u.display_name || coalesce(' (' || btrim(u.employee_id) || ')', '') || ' asks to '
              || CASE WHEN p IS NULL THEN 'remove their phone.' ELSE 'change their phone to ' || p || '.' END,
            '/admin/users?phone_changes=pending');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[d], 'phone_change_requested', 'Phone change to approve', u.display_name || coalesce(' (' || btrim(u.employee_id) || ')', '') || ' asks to '
              || CASE WHEN p IS NULL THEN 'remove their phone.' ELSE 'change their phone to ' || p || '.' END, '/admin/users?phone_changes=pending', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'idm_request_phone_change' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function idm_request_phone_change not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[d], 'phone_change_requested', 'Phone $E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in idm_request_phone_change';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in idm_request_phone_change';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (p_user, 'in_app', 'security_notice', p_title, p_body, '/profile');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[p_user], 'security_notice', p_title, p_body, '/profile', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'idm_security_notice' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function idm_security_notice not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[p_user], 'security_notice', p_title, $E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in idm_security_notice';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in idm_security_notice';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, id)
    VALUES (p_user, 'in_app', 'mfa_exemption', 'You are exempt from the GSDN Workspace MFA requirement',
      CASE WHEN p_until IS NULL THEN 'An administrator exempted your account from the GSDN Workspace MFA requirement until it is revoked.'
           ELSE 'An administrator exempted your account from the GSDN Workspace MFA requirement until ' || to_char(p_until AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC.' END
        || ' MFA required by Microsoft 365 is not changed.', '/profile', nid);$E24$; repl text := $E24$nid := public.notify_one(p_user, 'mfa_exemption', 'You are exempt from the GSDN Workspace MFA requirement', CASE WHEN p_until IS NULL THEN 'An administrator exempted your account from the GSDN Workspace MFA requirement until it is revoked.'
           ELSE 'An administrator exempted your account from the GSDN Workspace MFA requirement until ' || to_char(p_until AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC.' END
        || ' MFA required by Microsoft 365 is not changed.', '/profile', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'idm_set_mfa_exempt' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function idm_set_mfa_exempt not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[p_user], 'mfa_exemption', 'You are ex$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in idm_set_mfa_exempt';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in idm_set_mfa_exempt';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, id)
    VALUES (p_user, 'in_app', 'mfa_exemption', 'Your MFA exemption was revoked',
      'An administrator revoked the exemption of your account from the GSDN Workspace MFA requirement. Sign-in and step-up follow the normal MFA rule again.', '/profile', nid);$E24$; repl text := $E24$nid := public.notify_one(p_user, 'mfa_exemption', 'Your MFA exemption was revoked', 'An administrator revoked the exemption of your account from the GSDN Workspace MFA requirement. Sign-in and step-up follow the normal MFA rule again.', '/profile', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'idm_set_mfa_exempt' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function idm_set_mfa_exempt not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[p_user], 'mfa_exemption', 'Your MFA e$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in idm_set_mfa_exempt';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in idm_set_mfa_exempt';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (b.uploaded_by, 'in_app', 'import_batch', 'Your upload was approved by a System Admin',
            b.file_name || ': ' || p_approved || ' approved as they are, ' || p_incomplete || ' of them incomplete. ' || left(p_note, 200), '/templates/batches/' || p_batch::text);$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[b.uploaded_by], 'import_batch', 'Your upload was approved by a System Admin', b.file_name || ': ' || p_approved || ' approved as they are, ' || p_incomplete || ' of them incomplete. ' || left(p_note, 200), '/templates/batches/' || p_batch::text, NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'imp_admin_approve_finish' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function imp_admin_approve_finish not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[b.uploaded_by], 'import_batch', 'Your$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in imp_admin_approve_finish';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in imp_admin_approve_finish';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (b.uploaded_by, 'in_app', 'import_batch', CASE WHEN p_action = 'reject' THEN 'Rows of your upload were returned' ELSE 'Rows of your upload were decided' END,
            b.file_name || ': ' || p_approved || ' approved, ' || p_rejected || ' returned' || CASE WHEN p_action = 'reject' AND p_note IS NOT NULL THEN '. ' || left(p_note, 200) ELSE '' END,
            '/registers/' || b.register_key || '/batches/' || p_batch::text);$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[b.uploaded_by], 'import_batch', CASE WHEN p_action = 'reject' THEN 'Rows of your upload were returned' ELSE 'Rows of your upload were decided' END, b.file_name || ': ' || p_approved || ' approved, ' || p_rejected || ' returned' || CASE WHEN p_action = 'reject' AND p_note IS NOT NULL THEN '. ' || left(p_note, 200) ELSE '' END, '/registers/' || b.register_key || '/batches/' || p_batch::text, NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'imp_decide_register_finish' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function imp_decide_register_finish not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[b.uploaded_by], 'import_batch', CASE $E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in imp_decide_register_finish';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in imp_decide_register_finish';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    VALUES (b.uploaded_by, 'in_app', 'import_batch', CASE WHEN p_action = 'reject' THEN 'Rows of your upload were returned' ELSE 'Rows of your upload were decided' END,
            b.file_name || ': ' || p_approved || ' approved, ' || p_rejected || ' returned' || CASE WHEN p_action = 'reject' AND p_note IS NOT NULL THEN '. ' || left(p_note, 200) ELSE '' END,
            '/templates/batches/' || p_batch::text, 'sites');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[b.uploaded_by], 'import_batch', CASE WHEN p_action = 'reject' THEN 'Rows of your upload were returned' ELSE 'Rows of your upload were decided' END, b.file_name || ': ' || p_approved || ' approved, ' || p_rejected || ' returned' || CASE WHEN p_action = 'reject' AND p_note IS NOT NULL THEN '. ' || left(p_note, 200) ELSE '' END, '/templates/batches/' || p_batch::text, NULL, NULL, 'sites');$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'imp_decide_site_finish' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function imp_decide_site_finish not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[b.uploaded_by], 'import_batch', CASE $E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in imp_decide_site_finish';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in imp_decide_site_finish';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (b.uploaded_by, 'in_app', 'import_batch', CASE WHEN p_action = 'reject' THEN 'Rows of your upload were returned' ELSE 'Rows of your upload were decided' END,
            b.file_name || ': ' || p_approved || ' approved, ' || p_rejected || ' returned' || CASE WHEN p_action = 'reject' AND p_note IS NOT NULL THEN '. ' || left(p_note, 200) ELSE '' END,
            '/templates/batches/' || p_batch::text);$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[b.uploaded_by], 'import_batch', CASE WHEN p_action = 'reject' THEN 'Rows of your upload were returned' ELSE 'Rows of your upload were decided' END, b.file_name || ': ' || p_approved || ' approved, ' || p_rejected || ' returned' || CASE WHEN p_action = 'reject' AND p_note IS NOT NULL THEN '. ' || left(p_note, 200) ELSE '' END, '/templates/batches/' || p_batch::text, NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'imp_decide_stream_finish' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function imp_decide_stream_finish not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[b.uploaded_by], 'import_batch', CASE $E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in imp_decide_stream_finish';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in imp_decide_stream_finish';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
            VALUES (h.user_id, 'in_app', 'alert_rule', 'Proposed update from a linked record',
                    'A linked record changed. Review the proposed new version of ' || coalesce(r.target_code, r.target_register) || ' (' || t.target_field || ').', '/link-proposals',
                    (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = r.target_register));$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[h.user_id], 'alert_rule', 'Proposed update from a linked record', 'A linked record changed. Review the proposed new version of ' || coalesce(r.target_code, r.target_register) || ' (' || t.target_field || ').', '/link-proposals', NULL, NULL, (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = r.target_register));$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'link_triggers_run' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function link_triggers_run not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[h.user_id], 'alert_rule', 'Proposed u$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in link_triggers_run';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in link_triggers_run';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (adm, 'in_app', 'assignment_request', left(public.access_request_text('title', 'Access requested'), 200),
      left(who || ' ' || public.access_request_text('body', 'asks for access to') || ' ' || v_area || coalesce(E'\n' || note, ''), 2000), '/admin/profiles');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[adm], 'assignment_request', left(public.access_request_text('title', 'Access requested'), 200), left(who || ' ' || public.access_request_text('body', 'asks for access to') || ' ' || v_area || coalesce(E'\n' || note, ''), 2000), '/admin/profiles', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'me_request_access' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function me_request_access not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[adm], 'assignment_request', left(publ$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in me_request_access';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in me_request_access';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  VALUES (a, 'in_app', 'system', 'Test notification', 'This is a test of your notification settings.', '/profile')
  RETURNING id INTO nid;$E24$; repl text := $E24$nid := public.notify_one(a, 'system', 'Test notification', 'This is a test of your notification settings.', '/profile', NULL, NULL, NULL);$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'notif_my_test' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function notif_my_test not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$nid := public.notify_one(a, 'system', 'Test notification', 'This is a $E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in notif_my_test';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in notif_my_test';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    VALUES (u, 'in_app', 'security_alert', ttl, p_rule, '/admin/security-alerts?id=' || aid::text, 'admin.security_log');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[u], 'security_alert', ttl, p_rule, '/admin/security-alerts?id=' || aid::text, NULL, NULL, 'admin.security_log');$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'sec_alert_raise_at' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function sec_alert_raise_at not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[u], 'security_alert', ttl, p_rule, '/$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in sec_alert_raise_at';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in sec_alert_raise_at';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
    VALUES (d.created_by, 'in_app', 'site_draft_returned', 'A new site was returned to you', d.site_code || ': ' || left(btrim(p_note), 200), '/sites/new/' || d.id::text, d.region_id, 'sites');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[d.created_by], 'site_draft_returned', 'A new site was returned to you', d.site_code || ': ' || left(btrim(p_note), 200), '/sites/new/' || d.id::text, NULL, d.region_id, 'sites');$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'site_draft_decide' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function site_draft_decide not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[d.created_by], 'site_draft_returned',$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in site_draft_decide';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in site_draft_decide';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
      VALUES (d.created_by, 'in_app', 'site_draft_approved', 'A new site was approved', d.site_code, '/sites/' || sid::text, d.region_id, 'sites');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[d.created_by], 'site_draft_approved', 'A new site was approved', d.site_code, '/sites/' || sid::text, NULL, d.region_id, 'sites');$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'site_draft_decide' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function site_draft_decide not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[d.created_by], 'site_draft_approved',$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in site_draft_decide';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in site_draft_decide';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;

DO $do$
DECLARE def text; anchor text := $E24$INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
    VALUES (h.user_id, 'in_app', 'site_draft_assigned', 'A new site waits for approval', p_code, '/sites/new/' || p_id::text, p_region, 'sites');$E24$; repl text := $E24$PERFORM public.notify_emit(ARRAY[h.user_id], 'site_draft_assigned', 'A new site waits for approval', p_code, '/sites/new/' || p_id::text, NULL, p_region, 'sites');$E24$;
BEGIN
  def := pg_get_functiondef((SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'site_draft_notify_l2' ORDER BY length(pg_get_functiondef(p.oid)) DESC LIMIT 1));
  IF def IS NULL THEN RAISE EXCEPTION 'eng24 3033: function site_draft_notify_l2 not found'; END IF;
  IF position(anchor IN def) = 0 THEN
    IF position($E24$PERFORM public.notify_emit(ARRAY[h.user_id], 'site_draft_assigned', 'A$E24$ IN def) > 0 THEN RETURN; END IF;
    RAISE EXCEPTION 'eng24 3033: anchor not found in site_draft_notify_l2';
  END IF;
  IF (char_length(def) - char_length(replace(def, anchor, ''))) / char_length(anchor) <> 1 THEN
    RAISE EXCEPTION 'eng24 3033: anchor not unique in site_draft_notify_l2';
  END IF;
  EXECUTE replace(def, anchor, repl);
END $do$;
