# Assistant

## English walkthrough

The Assistant is an optional helper. It is closed by default: nobody sees it, and it reads and writes nothing, until a System Admin turns it on and gives the right to use it. Nothing is public and nothing is deleted.

1. Settings. A System Admin (or a person they delegate) opens Settings > Assistant. One connection is set up. The mode is Closed (default), Read only, or Read and write (writing needs reading). Every change is logged.
2. Provider. The provider is chosen in Settings: a local server inside the network, or an external provider. Each has its address, its list of models, its default model and its time limit. On a failure the system can switch once to the other provider. No data leaves the network while the switch that allows outside use is closed.
3. Safety. Provider keys are stored encrypted and are never shown. The assistant works with the same rights as the person using it and only reads. There is a daily limit for each person and for everyone, an audit log entry for each use (with the provider and model actually used), and one instant off switch that stops everything.
4. Features. Each feature has its own switch and works only when its switch is on and the mode is not Closed: text drafting, summaries, asking in plain words, data quality hints and reading documents. Every call passes the same gate (the right, the daily limit and the audit), and the assistant never changes a record.
5. Where to find it. A person with the right to view the Assistant module sees an "Assistant" screen in the menu. Its tabs:
   - Draft text: choose a site and write an optional instruction. The assistant writes a short draft from the fields of that site, and under each answer its sources are links that open the record.
   - Summary: choose a site and the assistant summarises the state of its tasks (the counts by state, the late ones and the last approved). The answer names its sources: the site and the tasks it used.
   - Search: ask about sites in plain words. The question becomes a limited filter (state, region, late and text) that the server checks and then applies with your own rights. You see the result, the number of matches and a sample with links. The assistant sees no row, and an invalid answer falls back to a plain text search.
   - Data quality: one press makes the server check the sites you can see with a fixed check (possible duplicate names, missing coordinates, missing sub-region). The assistant then writes the suggestions in plain language, each naming the sites it concerns with links. The server finds the results and the assistant only words them.
6. Log retention. The use log is kept for a limited time. Settings > Assistant has the retention in days (7 to 3650, default 365). A daily sweep from the scheduler deletes older log rows, and it can be switched off from the scheduler task list like any task.

7. Read scopes. The assistant reads a kind of data for a person only when the mode is not Closed, the person holds the assistant right, and the person holds the read scope for that data: sites, tasks, registers, documents, companies, warehouse, reports or dashboards. An admin grants the scopes in the permission grid (module AI read scope). No role has any scope by default. Row access and masked fields still apply on top.
