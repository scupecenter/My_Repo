# FR-12 slice 2 batch 1 - shared table for Online sessions and Departments

Status: draft. No migration, no contract change. Web only.

FR-12 moves the admin and log lists onto one shared table so they behave the same (sorting, phone card mode, print).

## What it does

- Online sessions (`pages/logs/OnlineSessions`) and Departments move onto the shared table.
- The Departments test moves onto the shared-table helpers.

## Out of scope

- New columns or actions on these lists.
- The lists of the later batches (Export log, Online now, Contractor performance, Announcement responses, As-built items).
