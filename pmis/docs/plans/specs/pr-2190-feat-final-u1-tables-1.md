# PR 2190: FINAL-U1 batch 1: Announcements, AnnouncementResults, Assignments on StandardTable

Status: built in this draft PR (branch `feat/final-u1-tables-1`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- test(e2e): scope the announcement body field to its dialog (ann-body also names a table body)
- test(web): closest row element as HTMLElement
- FINAL-U1 batch 1: Announcements, AnnouncementResults, Assignments on StandardTable

## Where it changes
Web screens and components:
- `apps/web/src/pages/AnnouncementResults.tsx`
- `apps/web/src/pages/Announcements.tsx`
- `apps/web/src/pages/Assignments.tsx`

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/web/src/pages/messagesAnnouncements.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
