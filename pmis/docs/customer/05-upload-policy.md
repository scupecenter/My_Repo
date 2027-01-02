# Upload policy for the Master import

1. Open Settings > Data > Imports. The "Upload policy" box sits under the background threshold. The gear on the Master import, batch and Templates screens leads here.
2. "Enforce the sequence" is the default and changes nothing: the sequencing locks of each site decide, as before.
3. "Accept incomplete data" opens the sites of a Master import file when you apply it. The data then enters in any order. The sites are opened through the same switch as the lock button of the site page, so it needs the right to unlock for each region of the file, a reason and a fresh step-up. Every site gets an audit row.
4. A task approved on an open site while a lock would have held it is flagged "Admin override", as for any open site.
5. The import status list of a run or batch shows what is missing for each site (a task without an actual date while the next task has one, or a missing delivery scenario).
6. Only a System Admin, or a delegate of Settings edit for all regions, changes the policy. Every change needs a reason and is audited with the old and new value.

What does not change: no right, role or grant. The historical load opens its own sites and ignores the policy. Sites created by the same apply ("create sites") keep their locks. The mode "valid rows only" is not available yet.
