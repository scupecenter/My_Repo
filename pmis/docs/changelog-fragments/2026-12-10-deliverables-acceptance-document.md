## 2026-12-10 (Added): Acceptance-document field in the deliverables register (LS-1 item 8, migration 9787, contract 0.15.9787)
**Added**
- A named document field, "Acceptance document", in the Documents tab of the deliverables register: the deliverable's acceptance document is uploaded there and kept with its versions in the document library. Optional: it is not required at submission, and the text "Acceptance reference" field and the current deliverable-document rule stay as they are. It appears for a new record at its first entry version; an older record with a saved snapshot stays on its fields even when edited, reopened, or given a new version, a record without a snapshot may receive it at the first due sync, and an authorized editor can add it manually to any old version — with no backfilling at all.
**Decisions**
- No new data table and no change to rights, roles, or API endpoints.
