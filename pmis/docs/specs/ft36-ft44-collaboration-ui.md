# FT-36 and FT-44: Collaboration screen (mind maps and video comments)

Status: built in this PR, stacked on the collaboration lane (migration 8060). No new table, permission key or public endpoint.

## Requirements
The lane gave the API only: canvas documents (FT-36 mind map), video comments (FT-44) and the six feature switches. This PR adds the web screens and the openapi entries for those doors. The work list text for FT-36 and FT-44 is not in the repo, so this is the default reading: the most complete one that reuses what exists.

## Design
- Route `/collaboration` (no menu entry; reach it by link). Two tabs, each shown only while its switch is on: Mind maps (`canvas`) and Video comments (`video_comments`). With both off the page says so.
- Mind map: a tree of ideas (text, sub-ideas, collapse). Edges follow the parent links on save. Title, private or shared. Save sends the version read as `If-Match`; a stale version is refused by the API and nothing is overwritten. Save and delete ask for a reason (3 or more characters) in the shared form dialog.
- Video comments: pick a video by its file id or link. Each comment has a time (m:ss) and an optional pin on the frame (0 to 1 each way). Replies sit under the first comment and take its time. Resolve and reopen ask for a reason. Resolved comments can be hidden.
- Settings > Screens > Collaboration (System Admin): the six switches with a reason, audited by the API. Calls and autonomous agents stay off by default; this screen only switches them.
- Mock handlers follow the API rules (switch off is 409, missing If-Match is 428, stale is 412, reason under 3 characters is 422).

## What was built
- openapi: `/collaboration/settings`, `/collaboration/settings/{key}`, `/collaboration/canvas`, `/collaboration/canvas/{id}`, `/collaboration/video-comments`, `/collaboration/video-comments/{id}/resolve`; `gen:api` run.
- Web: `api/collaboration.ts`, `pages/Collaboration.tsx`, `pages/settings/CollaborationSettings.tsx`, route, Settings section and where-used entry, i18n EN and AR, mock handlers and route parity entries.
- Tests: `pages/Collaboration.test.tsx`, route parity in `localSignIn.test.tsx`.

## Not in this PR
Whiteboard drawing, canvas members, chat channels, template gallery, calls and agents screens. The API doors exist; they are separate work items.
