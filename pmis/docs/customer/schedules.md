# Schedules

Settings > Data > Schedules (administrators).

- **Hour of each nightly job:** daily job (default 02:00), storage purge (03:00), malware rescan (04:00), log integrity check (03:00). Times are in the organisation time zone. A saved hour applies at once.
- **Run now:** starts a job without waiting for its hour. It asks for a reason and is recorded in the audit log. The result is in Logs > Job runs.
- **Switches:** the list of jobs and whether each is on. Turn one on or off in Logs > Job runs.

Every change asks for a reason and is recorded in the audit log.

**Late jobs:** for each job you set how many hours it may go without a good run. A job past that limit shows as late. Defaults: 26 hours for the nightly jobs, 3 hours for the hourly policy step. This only shows the state; nothing is sent. A job that is switched off is never late.
