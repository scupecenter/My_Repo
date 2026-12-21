## Security: region scope in the portfolios summary is taken from the user's permissions

- The `portfolios_rollup_run` function ignores the scope the caller sends, and computes the region scope in the database from the user's own portfolio-view permission. Whoever does not hold the permission has their request refused.
- The portfolios list `GET /project-portfolios` shows project codes only for projects where the user sees one of their sites.
- No change to permissions: the change only narrows access.
