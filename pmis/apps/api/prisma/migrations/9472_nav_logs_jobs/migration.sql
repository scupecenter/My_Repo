-- 9472 (AUTO-ACT-SMTP-VAPID-JOBS): the /admin/jobs screen (built in 9471) joins the side-menu catalogue, on the 0081/0082 pattern.
-- ord 45: the logs block ends at 43 (logs.system) and 44 is taken by warranty_dlp; 45 is the next free ord.

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('logs.jobs', 'logs', 45, '9472')
ON CONFLICT (key) DO NOTHING;
