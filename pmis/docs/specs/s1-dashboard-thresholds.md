# Settings review item 1: dashboard thresholds

Status: built in this PR (migration 2780, contract 0.15.2780).

## What it does
Settings > Screens > Dashboard > Dashboard thresholds (admin only) edits two day counts that were fixed in the code. Each default is the former value, so nothing changes until a value is saved.

| Key | Default | Range | Used by |
| --- | --- | --- | --- |
| stale_days | 30 | 1-365 | dashboard operations card: open risks and issues unchanged for this many days count as stale |
| due_soon_days | 7 | 1-90 | dashboard operations card: open invoices due within this many days count as due soon |

## Data
Setting `dashboard.thresholds` in the existing `settings` table. Functions `dashboard_thresholds_json()` (internal, definer only), `dashboard_thresholds_get()` (the admin read door) and `admin_save_dashboard_thresholds(jsonb,text,integer)`: owner pmis_definer, EXECUTE to pmis_definer and pmis_app. admin.settings edit, reason, If-Match, audit `dashboard_thresholds_update`. No table, no permission key, no role. The object can take more day counts later without a new key.

## Not done on purpose
The data hub change window (item 2) is a separate item. Reading the Idle setting from these thresholds is on hold and not built.
