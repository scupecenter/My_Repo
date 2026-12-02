# Related records for a user, a cluster and a region (gap 1 of the links review)
Status: built in this PR. Read only. No migration, no table, no key, no setting.

## What
`GET /entities/{kind}/{id}/related` (0.15.904) gets three more kinds, in the one reader `entity-related.service.ts`.
- `user`: register records that name the person in a `user` or `multi_user` field or hold the ball (`ball_in_court_user_id`), plus tasks and snags with the ball in the person's court. Anchor: the view right of the `users` module.
- `cluster`: the sites of the cluster. Anchor: the `sites` view and the region of the cluster.
- `region`: the sites of the region. The id is the region number. Anchor: the `sites` view, and the region must be in the caller's regions.
- The Users detail page shows the panel (`EntityRelated`). Clusters and regions have no detail page, so only the API serves them.

## Safety
Same checks as the other kinds: each group needs the module view and its own regions, a group the caller may not read is left out whole, register rows pass row-level security, a hidden anchor is a 404. Row cap 200 per read.

## Not covered
- Contract: there is no contract entity (only `contract_ref` and dates on a company), so the company kind is the answer.
- Tasks assigned by matrix level or group are not listed under a user, only the ball holder. Snag responsible party is a company, not a user.
- No Settings switch: the kinds are read only views over existing links.
