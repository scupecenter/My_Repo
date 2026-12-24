# Recording an absence answers inside the request budget (99965)

Recording an absence no longer walks the whole absences table and every
candidate lead with a permission check per row. The lead rule now checks
only the regions that decide it, the visible-absences read resolves each
visible person once, the lead notice reads the absent person's regions
once, and the open-task count counts pinned tasks on their index. The
rules for who may record and see an absence, who is notified, and the
open-task number itself are unchanged; a create that took most of the
30-second request budget under load, and sometimes passed it and answered
500, now completes well inside it.
