# One activity feed (FR-6 step 2)

- The Activity tab of a task or register record can ask the API for history and comments in one list (`include=comments`). Without it the answer is the history alone, as before.
- `include=comments,links` also lists the links to and from the record (type, direction, other record). A link to a record the person cannot read is not listed. Links are the derived mirror, so removals are not shown.
- Comments show only while the kind has the `comments` feature active in Settings > Registers > Entity features. Hiding the feature removes them from the feed.
- Nobody gets to see more than before: each source applies its own read rule. A person who cannot open the record gets 404.
- No migration, no setting. Rollback: stop sending `include=comments`.
