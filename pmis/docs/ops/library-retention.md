# Retention per document type and the due-for-disposal list

Contract 0.15.1515, migration 1515. Settings > Documents > Retention (System Admin) and Library > Disposal.

## How it works
1. Settings > Documents > Retention holds the years an approved document of each type is kept. A type with no number is kept forever (the default for every type). Saving needs a System Admin, a reason and the current ETag, and is audited (`library_retention_update`).
2. The moment a type gets a retention, the approved documents older than it leave the Archive: its card counts and its list no longer show them, and the bulk zip skips them. Nothing is deleted; the files stay where they are.
3. Library > Disposal lists exactly those documents, most overdue first: site, region, document, file, when it was approved, the retention, since when it is due and by how many days. The list is read-only. A row opens the Archive list of its document type with the hidden rows shown (the `due=true` view), so the document can still be opened and checked.
4. Lowering a retention can hide documents at once; raising it or clearing it brings them back to the Archive. The clock runs from the approval date; a document never approved is never due.

## Audit and rights
The setting write is audited with before and after values and needs a System Admin with a reason. The Disposal list and the Archive hiding follow the existing Documents view right and the caller's regions; there is no separate right to grant.

## Not in this slice
There is no disposal action (marking a document disposed, a destruction certificate, a legal hold). The list is a report for the records process; the files are never deleted by the workspace.
