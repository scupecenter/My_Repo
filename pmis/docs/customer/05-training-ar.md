# 05 — User training material

Training material for every role in the "Sham ALM" system. The core session lasts two hours, and the role session one hour. Use a training copy with sample data, not real data. Full details are in [01-system-overview.md](01-system-overview.md), and the acceptance plan is in `docs/test-plans/uat-plan.md`.

## 1. Core session for all users (two hours)

| Minutes | Topic | Exercise |
|---|---|---|
| 15 | Signing in: one field (email, employee number, or registered phone), switching between Arabic and English and between light and dark mode | Sign in and switch the language |
| 15 | Side menu, search, quick settings (the gear), My notifications | Search for a site, a task, and a document |
| 25 | Site register (Site Master): filters, column ordering, saved views, export, site card | Save a view for your region and export it |
| 30 | The task: entry, then review, then approval; mandatory documents; the "Send for review" button; rejection with a note | Enter a sample task, upload its documents, and send it |
| 15 | Follow-up and progress dashboard: indicators, delay and its cause | Explain why one site is delayed |
| 20 | Registers (procurement, warehouse, quality, risks, and others): create, edit, send, and approve | Create a record in your role's register |

Points the trainee must leave with:
- Approval covers the whole task: dates and documents together. Do not send before filling every mandatory document field.
- Contractors and suppliers do not sign in to the system. A company employee enters their data and uploads their documents, and the responsible party is attributed in the task.
- What you cannot see because it is outside your region or your rights does not appear in lists, search, or export. This is intentional.
- Every important change is recorded in the audit log under the name of the person who made it.

## 2. Role sessions (one hour per role)

| Role | What they train on |
|---|---|
| Project Manager | Follow-up dashboard, final closure approval, delay-recovery decisions, reports |
| RF & Design / Acquisition | The RF & Design and Acquisition registers, study and approval dates, document upload |
| CW Team Lead and engineers | Civil-works tasks, documents, generated CW forms, Grid Power and Optical Fiber |
| TE Team Lead and engineers | Installation and commissioning tasks, handover, As-Built |
| Inventory Supervisor | Warehouse: receipt, issue, and serial numbers |
| Project Support | Procurement PR, PO, and WO; assignment to teams; cash advances |
| Management (read only) | Reading the follow-up dashboard and reports; no entry and no approval |

## 3. The approval cycle in five steps

1. The person entering the data fills in the dates, uploads the mandatory documents, and presses "Send for review".
2. The reviewer checks and sends it for approval or rejects it with a note.
3. The approver approves or rejects with a note. A rejection goes back one level.
4. The person whose task was rejected reads the note, corrects it, and resends it.
5. After final approval, stages, gates, and indicators update automatically.

## 4. Common mistakes

| Mistake | Correct approach |
|---|---|
| "The send button is disabled" | A mandatory document is missing. Open the task and complete the red fields |
| "I cannot see the site" | The site is outside your region. Ask the system admin to add the region to your assignment |
| "I cannot edit the record" | The record is locked after approval. Ask the person with the right to reopen it, with a written reason |
| Editing the same data in Excel and then in the system | After launch, the system is the reference. Do not edit the Excel file |

## 6. The quick guide inside the system

Inside the system there is a quick guide and a "What's new" page, both from the menu that appears when you press your name at the top of the screen. The guide explains in formal language what each part does: signing in, My work, registers, templates and import, notifications, settings, and help. The "What's new" page shows what changed recently, from newest to oldest, and a dot appears beside it while there are notes you have not opened on this browser. The texts are in Arabic and English and follow the screen language.

## 5. Measuring training success

- Every trainee performs their role exercise alone, without help.
- A short evaluation form after each session: clarity, pace, what is missing.
- Attendance is recorded, and anyone who did not attend is followed up before their real account is opened.
