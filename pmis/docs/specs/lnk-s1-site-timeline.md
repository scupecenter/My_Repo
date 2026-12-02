# LNK-S1: merged site timeline

Status: built in this PR. Web only: no API change, no migration, no table, no key.

## Problem
The site Activity tab showed only the Audit Log rows of the site. Events that are not Audit Log rows of the site (a snag raised or closed, a document uploaded) were on other tabs only.

## What it does
The Activity tab opens on a merged timeline, newest first: the Audit Log rows of the site, snags raised and closed (`GET /sites/{id}/snags`), documents uploaded (`GET /documents?site_id=`). A switch returns to the audit table as before. Kind chips filter the list.

Each source is read through its own existing endpoint, so each keeps its own rights. A source the caller may not read is left out and the tab names it ("Not shown: audit log"). `buildTimeline` (lib/siteTimeline.ts) merges and sorts; rows with no valid date are dropped.

## Not done on purpose
No server-side merge and no new event store: new sources are added to `buildTimeline` as their endpoints exist. Paging loads more audit rows only; snags (200) and documents (200) come in one page each.
