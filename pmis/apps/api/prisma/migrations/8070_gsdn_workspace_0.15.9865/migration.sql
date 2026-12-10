-- 8070 (schema label 0.15.9865): mirror repair record. The db/sql mirrors for migrations 0346 and 0347 were
-- re-seated to match their content's migration number (345_comment_reactions_resolve.sql -> 346_comment_reactions_resolve.sql,
-- 346_user_contrast.sql -> 347_user_contrast.sql), together with the other drifted mirrors (100 -> 101_site360_sections,
-- 103 -> 104_site360_rows, 105 -> 106_site360_rows_sources, 183 -> 184_lessons_learned_register, 255 -> 256_web_push,
-- 658 -> 659_scheduled_export_mail).
--
-- WHY HERE. Migrations that already merged are immutable, so the "Mirror of this file" headers inside 0346 and 0347 keep
-- their original text (naming the old mirror paths) even though those files now live under the corrected names. This
-- migration carries the repair as part of the migration history and is the reference the corrected mirror paths cite.
--
-- DB CHANGE. None. This migration executes no change; it is a record only.
-- Mirror of this file: pmis/db/sql/8070_gsdn_workspace_0.15.9865.sql (identical content).

SELECT 1;
