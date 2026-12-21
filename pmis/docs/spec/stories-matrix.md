# Stories: Responsibility Matrix

Sources: owner-answers-2026-11-04.md "Workflow rules" and "Groups"; BP §14. The seed comes from the `entry_role` column of `task-catalogue.csv`, plus the stage owners in BP §03.
Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Sources: owner-answers-2026-11-04.md "Workflow rules" and "Groups"; BP §14. The seed comes from the `entry_role` column of `task-catalogue.csv`, plus the stage owners in BP §03.

## MX-01 Matrix per stage
- **Given** the Matrix screen
  **When** an admin opens it
  **Then** it shows one row per stage (1–10, plus Dismantle and each register), with an L1 (Data Entry) cell and an L2 (Data Reviewer & Approver) cell. L2 is stored as cell level 3 (the cell the engine reads for the final approver). The middle cell (level 2) is not used.
- **Given** a fresh installation
  **When** the seed runs
  **Then** the cells are filled as follows. ASSUMPTION: this is the default seed.
  - L1 Data Entry: the sub-role from the catalogue.
  - L2 Data Reviewer & Approver: the stage's main role. For example, CW Team Lead for stages 2–4.
  - Final Closure: approved by the Project Manager.

## MX-02 Cell accepts users, roles, groups or a mix
- **Given** a cell
  **When** an admin adds a user, a role and a group to it
  **Then** every resolved person gets the task in their inbox, and group claim rules apply (WF-05).
- **Given** a cell
  **When** it is left empty and saved
  **Then** the save is refused, because every level (L1 and L2) needs a holder.

## MX-02b A role in a cell resolves through assignment rows
Source: owner-answers-2026-11-04.md, "Role assignment is many-to-many"; AU-10.
- **Given** an L2 cell that holds the role "CW Team Lead"
  **When** a task reaches L2
  **Then** the holders are the users with an *active* assignment row for that role. The row must have a permission level of review (approve) or higher, must include the task's module, and must include the site's region.
- **Given** a person who holds that role with entry rights only
  **When** holders are resolved
  **Then** they are not a holder for L2.
- **Given** the assignment rows change (added, ended or expired)
  **When** the next level transition happens
  **Then** the new holders are used. A task already claimed stays with its claimant while the claimant's row is active.
- **Given** a person who holds L1 under one role and L2 under another role for the same stage
  **When** they submit
  **Then** self-skip applies (WF-04), because self-skip compares people, not roles.
- ASSUMPTION: the levels are ordered view < entry < review < approve < admin, and a higher level includes the lower ones.

## MX-03 Region-scoped holders
- **Given** a cell that holds "CW Reviewers Region A" and "CW Reviewers Region B"
  **When** a task for a Region A site arrives
  **Then** it is routed only to the holders whose visibility includes Region A (VI-02).
- **Given** a task that no holder can see
  **When** it is routed
  **Then** it goes to the System Admins with the alert "no eligible holder".
  - ASSUMPTION: this is how unroutable tasks are handled.

## MX-04 Change with step-up and audit
- **Given** a Matrix change
  **When** it is saved
  **Then** step-up MFA is required, and the audit log stores the before and after values.
  **And** the change applies to new level transitions only. Tasks already claimed stay with their claimant. (ASSUMPTION)

## MX-05 Two fixed levels
- **Given** any stage
  **When** an admin opens its row
  **Then** it has exactly two levels, L1 and L2. The number of levels is not editable (owner decision 2026-11-01).

## MX-06 Self-skip preview
- **Given** a Matrix where one person holds both L1 and L2
  **When** the admin views the Matrix
  **Then** the cell shows the hint "level will be skipped for X", so the skip is visible before it happens.
