# Settings: change preview before save

Status: built in this PR. Product: Telecom Site Delivery Workspace. Non-AI, additive, web only (no migration, no endpoint).

## What it does
Every save of a setting (`PUT /settings/...`) first shows a "Review the change" dialog: each value that changes, as "Now" and "After saving", with Back and "Save the change". Back sends nothing and the form keeps the person's edit with the message "Not saved." Confirm sends the save as before (reason, If-Match and the audit row are unchanged).

## How
- One place: the API client (`api/client.ts`). Before a `PUT /settings/...` it reads the saved value with a `GET` of the same path and compares it with the body, key by key (`lib/changeDiff.ts`). `reason`, `version` and the audit fields are never shown; keys the body does not carry are not compared. No difference, or a path that cannot be read, means no preview and the save goes on.
- The dialog is `components/ChangePreview.tsx`, mounted once in `main.tsx`. Because it sits in the client, every settings screen gets it, including future ones, with no per-screen code.
- A personal switch "Preview changes before saving" at the top of Settings (kept on this device, on by default) turns it off.

## Limits and choices
- The preview is a read of what is saved and does not change it; the save still checks the version (If-Match), so a change made by someone else in between is refused as before.
- Values are shown as stored (field names with spaces for underscores). Long values are cut at 120 characters; more than 40 changes show the first 40 and a count.
- Not shown for saves outside `/settings/` (records, views, personal preferences).

## Out of scope
Per-field labels in each screen's own words, undo after save, AI summaries.
