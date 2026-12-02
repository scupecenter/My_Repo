## DI-14 step 2 screen: undo a whole import batch from the batch screen (migration 2002)

### إضافة
- The import batch screen gains the Undo action: the plan row by row with the counts, a reason, then what ran (discarded, retired, restores sent for review) and the rows that were left with the reason of each. Task rows and site drafts stay out, as the door says. Switch: the ui.features section import_undo (default on), Settings > Screens > Interface; off hides the action, the door is unchanged. No table, no permission change.
