# Gap 17: related-record line on notifications

## Problem
A notification shows a title and a link, but not which record it is about, so a person opens it to find out.

## Decision
An optional line under the notification: the site and task for a task notification, or the register and record label for a notification whose link points at a register record. The line comes from the same foreign keys the related-records view (`entity-related`) reads; no table and no new link.

## Switch
ui.features section `notification_context`, switch `line`, off by default (Settings > Interface, EN and AR, hover hint, reason, audit). With it off the list is unchanged.

## Privacy
`GET /notifications` already hides notifications of a module or region the caller can no longer read. The line is read through the caller's own row-level security, so a record the caller may not read gives no line.

## Migration
4134, additive: the section in the seed and validation of `ui.features` (patched in place, idempotent) and the helper `notification_context_on()`.
