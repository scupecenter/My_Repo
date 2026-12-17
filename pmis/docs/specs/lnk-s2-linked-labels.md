# LNK-S2: a label across linked records

Status: built in this PR. Web only: no API change, no migration, no table, no key.

## Problem
Personal labels exist for a site, a register record, a task and a document, one record at a time. Putting one label on a record and everything it links to took one click per record.

## What it does
The Related records panel of a register record gets "Label all linked records": pick one of your own labels, and it is put on every linked record (both directions). The pages of each group not yet loaded are read first (up to the reader's 200 per group), then each record gets the label through the existing `POST /labels/{id}/assign` (repeating it changes nothing). The panel says how many records were labelled.

The labels stay personal. The linked records come from the related-records reader, so a record the caller cannot read is not in the list and is not labelled. Taking a label off stays per record (existing unassign).

## Not done on purpose
No server-side bulk call and no label that follows a link by itself: a record linked later is not labelled automatically.
