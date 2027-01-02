# Connect advanced operational surface (PLATREV-20261213-12/13/15/16/18/19)

- Connect page now carries the advanced working surface over the guarded
  `/connect/advanced/*` doors (master + sub-switches off by default, panel
  hidden while off): moderation queue, resolve actions, appeals and repeat
  offenders (12); eDiscovery search/export and DLP scan (13); project/site
  channel ensure and lifecycle sync/rename/archive/reopen (15); contextual
  thread open/list (16); privacy-scoped channel analytics overview/thread
  (18); message edit history (19). Client hooks in `api/msg.ts`; settings
  surface unchanged; no permission logic in the UI.
